//! ../src/write.ts in Rust, slice 6d (identities and the Space API): the class tables (CLASSES and KEPT_ONLY, each class's
//! IFC entity, its IFC2X3 entity, and the attributes after Tag), the Space object API spaceFrom builds (has, value, num,
//! text, flag), and the Writer's identity steps: vwRecord, vwEntityOf, vwClassOf, vwGuidOf, keptGuid, keptFieldsOf,
//! keptClassOf, keptClass, keptInTokens, keptWholeOf, onceKeyOf, wholeElementOf and guidOf, with the pieces loop that
//! files each mesh under its object (write.ts, about lines 500 to 530). The plug-in name tests (each class's `test`
//! regular expression) come with the steps that use them.

use crate::fx::HashMap;

use rodeo_codecs::step21::step_string;
use rodeo_format::js;
use rodeo_format::json::{self, J};
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

use crate::predefined::{predefined_slot_of, shape_type_of};
use crate::write::{arr, str_or_empty, truthy, FieldIn, IfcInput, MeshIn, Writer};

/// A class the writer writes an object as (write.ts's ClassKind, without its name test): its IFC entity, the entity
/// IFC2X3 writes in its place (`entity_2x3`, when it has none of its own), and the attributes after Tag in IFC4 and
/// IFC4X3 (`tail`) and in IFC2X3 (`tail_2x3`), each written with its leading comma.
#[derive(Clone, Copy, Debug)]
pub struct ClassKind {
    pub entity: &'static str,
    pub entity_2x3: Option<&'static str>,
    pub tail: &'static str,
    pub tail_2x3: &'static str,
}

/// The classes an object's plug-in names say it is (write.ts's CLASSES).
pub static CLASSES: &[ClassKind] = &[
    ClassKind { entity: "IFCCURTAINWALL", entity_2x3: None, tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCWALL", entity_2x3: None, tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCSLAB", entity_2x3: None, tail: ",.NOTDEFINED.", tail_2x3: ",.NOTDEFINED." },
    ClassKind { entity: "IFCROOF", entity_2x3: None, tail: ",$", tail_2x3: ",.NOTDEFINED." },
    ClassKind { entity: "IFCDOOR", entity_2x3: None, tail: ",$,$,$,$,$", tail_2x3: ",$,$" },
    ClassKind { entity: "IFCWINDOW", entity_2x3: None, tail: ",$,$,$,$,$", tail_2x3: ",$,$" },
    ClassKind { entity: "IFCSTAIR", entity_2x3: None, tail: ",$", tail_2x3: ",.NOTDEFINED." },
    ClassKind { entity: "IFCCOLUMN", entity_2x3: None, tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCBEAM", entity_2x3: None, tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCRAILING", entity_2x3: None, tail: ",$", tail_2x3: ",$" },
];

/// The classes an element brought in from an IFC is written back as, by the class it kept (write.ts's KEPT_ONLY).
pub static KEPT_ONLY: &[ClassKind] = &[
    ClassKind { entity: "IFCMEMBER", entity_2x3: None, tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCPLATE", entity_2x3: None, tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCCOVERING", entity_2x3: None, tail: ",$", tail_2x3: ",$" },
    ClassKind { entity: "IFCFURNITURE", entity_2x3: Some("IFCFURNISHINGELEMENT"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCFURNISHINGELEMENT", entity_2x3: None, tail: "", tail_2x3: "" },
    ClassKind { entity: "IFCMECHANICALFASTENER", entity_2x3: None, tail: ",$,$,$", tail_2x3: ",$,$" },
    ClassKind { entity: "IFCDISTRIBUTIONFLOWELEMENT", entity_2x3: None, tail: "", tail_2x3: "" },
    ClassKind { entity: "IFCFLOWSEGMENT", entity_2x3: None, tail: "", tail_2x3: "" },
    ClassKind { entity: "IFCDUCTSEGMENT", entity_2x3: Some("IFCFLOWSEGMENT"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCPIPESEGMENT", entity_2x3: Some("IFCFLOWSEGMENT"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCCABLESEGMENT", entity_2x3: Some("IFCFLOWSEGMENT"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCCABLECARRIERSEGMENT", entity_2x3: Some("IFCFLOWSEGMENT"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCFLOWFITTING", entity_2x3: None, tail: "", tail_2x3: "" },
    ClassKind { entity: "IFCDUCTFITTING", entity_2x3: Some("IFCFLOWFITTING"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCPIPEFITTING", entity_2x3: Some("IFCFLOWFITTING"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCCABLEFITTING", entity_2x3: Some("IFCFLOWFITTING"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCCABLECARRIERFITTING", entity_2x3: Some("IFCFLOWFITTING"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCFLOWTERMINAL", entity_2x3: None, tail: "", tail_2x3: "" },
    ClassKind { entity: "IFCAIRTERMINAL", entity_2x3: Some("IFCFLOWTERMINAL"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCSANITARYTERMINAL", entity_2x3: Some("IFCFLOWTERMINAL"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCLIGHTFIXTURE", entity_2x3: Some("IFCFLOWTERMINAL"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCOUTLET", entity_2x3: Some("IFCFLOWTERMINAL"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCSPACEHEATER", entity_2x3: Some("IFCFLOWTERMINAL"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCFLOWMOVINGDEVICE", entity_2x3: None, tail: "", tail_2x3: "" },
    ClassKind { entity: "IFCPUMP", entity_2x3: Some("IFCFLOWMOVINGDEVICE"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCFAN", entity_2x3: Some("IFCFLOWMOVINGDEVICE"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCCOMPRESSOR", entity_2x3: Some("IFCFLOWMOVINGDEVICE"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCFLOWCONTROLLER", entity_2x3: None, tail: "", tail_2x3: "" },
    ClassKind { entity: "IFCVALVE", entity_2x3: Some("IFCFLOWCONTROLLER"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCDAMPER", entity_2x3: Some("IFCFLOWCONTROLLER"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCFLOWSTORAGEDEVICE", entity_2x3: None, tail: "", tail_2x3: "" },
    ClassKind { entity: "IFCENERGYCONVERSIONDEVICE", entity_2x3: None, tail: "", tail_2x3: "" },
    ClassKind { entity: "IFCBOILER", entity_2x3: Some("IFCENERGYCONVERSIONDEVICE"), tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCRAMP", entity_2x3: None, tail: ",$", tail_2x3: ",.NOTDEFINED." },
    ClassKind { entity: "IFCSTAIRFLIGHT", entity_2x3: None, tail: ",$,$,$,$,$", tail_2x3: ",$,$,$,$" },
    ClassKind { entity: "IFCRAMPFLIGHT", entity_2x3: None, tail: ",$", tail_2x3: "" },
    ClassKind { entity: "IFCFOOTING", entity_2x3: None, tail: ",$", tail_2x3: ",$" },
];

/// Whether a GlobalId reads as one: 22 characters, the first 0 to 3, the rest letters, digits, `_` or `$` (the TypeScript's
/// /^[0-3][0-9A-Za-z_$]{21}$/).
pub fn is_guid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 22 && (b'0'..=b'3').contains(&b[0]) && b[1..].iter().all(|c| c.is_ascii_alphanumeric() || *c == b'_' || *c == b'$')
}

/// Whether a record's name is one Vectorworks' IFC identity keeps (/^NNA_TIfc[A-Za-z]+$/).
pub fn is_vw_name(name: &str) -> bool {
    match name.strip_prefix("NNA_TIfc") {
        Some(rest) => !rest.is_empty() && rest.bytes().all(|c| c.is_ascii_alphabetic()),
        None => false,
    }
}

/// The class an entity name is written as: CLASSES, else KEPT_ONLY (write.ts's `CLASSES.find(...) ?? KEPT_ONLY.find(...)`).
pub fn class_named(entity: &str) -> Option<&'static ClassKind> {
    CLASSES.iter().chain(KEPT_ONLY.iter()).find(|c| c.entity == entity)
}

/// The value of the first field named `name` in a record (undefined when none): `record.fields.find(...)?.value`.
fn field_value<'v>(record: &'v Value, name: &str) -> &'v Value {
    arr(record.get("fields")).iter().find(|f| f.get("name").as_str() == Some(name)).map(|f| f.get("value")).unwrap_or(&Value::Undefined)
}

/// The entity a Vectorworks identity name names: `IFC` and the name's rest in capitals (NNA_TIfcSpace gives IFCSPACE).
fn vw_entity(name: &str) -> String {
    format!("IFC{}", name["NNA_TIfc".len()..].to_ascii_uppercase())
}

/// A UTF-16 text's code units, for the orders JavaScript's string comparison gives.
fn units(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// A kept whole (write.ts's keptWholeOf result): its GlobalId, the fields it kept, and the class it is written as.
#[derive(Clone, Debug)]
pub struct KeptWhole {
    pub guid: String,
    pub fields: HashMap<String, String>,
    pub kind: &'static ClassKind,
}

/// A Value as JSON.parse's tree (for JSON.stringify): undefined is absent from an object and null in an array, and a
/// number that is not finite is null, as JSON.stringify writes them.
pub(crate) fn json_of(v: &Value) -> Option<J> {
    Some(match v {
        Value::Undefined => return None,
        Value::Null => J::Null,
        Value::Bool(b) => J::Bool(*b),
        Value::Num(x) => {
            if x.is_finite() {
                J::Num(*x)
            } else {
                J::Null
            }
        }
        Value::Str(s) => J::Str(units(s)),
        Value::Str16(u) => J::Str(u.clone()),
        Value::Arr(items) => J::Arr(items.iter().map(|i| json_of(i).unwrap_or(J::Null)).collect()),
        Value::Obj(entries) => J::Obj(
            json::js_order(entries.iter().filter_map(|(k, v)| json_of(v).map(|j| (units(k.as_str()), j))).collect()),
        ),
        Value::Nums(a) | Value::F64s(a) => J::Arr(a.iter().map(|x| if x.is_finite() { J::Num(*x) } else { J::Null }).collect()),
        _ => J::Null,
    })
}

/// The Space object API (write.ts's spaceFrom): has, value, num, text and flag over a Space's fields, where a name a
/// field repeats takes the last of its fields (the Map of spaceFrom).
pub struct SpaceApi<'a> {
    pub fields: &'a [FieldIn<'a>],
}

impl<'a> SpaceApi<'a> {
    /// The last field named `name`, if any.
    fn last(&self, name: &str) -> Option<&'a FieldIn<'a>> {
        self.fields.iter().rev().find(|f| f.name == name)
    }

    pub fn has(&self, name: &str) -> bool {
        self.last(name).is_some()
    }

    /// value(field): the value, or none when the Space has no such field.
    pub fn value(&self, name: &str) -> Option<&'a Value> {
        self.last(name).map(|f| f.value)
    }

    /// num(field) = Number(value(field)) || 0: NaN and zero both give zero.
    pub fn num(&self, name: &str) -> f64 {
        let x = match self.value(name) {
            None | Some(Value::Undefined) => f64::NAN,
            Some(Value::Num(x)) => *x,
            Some(Value::Bool(b)) => {
                if *b {
                    1.0
                } else {
                    0.0
                }
            }
            Some(Value::Null) => 0.0,
            Some(Value::Str(s)) => js::to_number(s),
            Some(_) => f64::NAN,
        };
        if x.is_nan() || x == 0.0 {
            0.0
        } else {
            x
        }
    }

    /// text(field) = String(value(field) ?? ""). A text with a lone surrogate is kept as its units.
    pub fn text(&self, name: &str) -> Value {
        match self.value(name) {
            None | Some(Value::Undefined) | Some(Value::Null) => Value::Str(String::new()),
            Some(Value::Str(s)) => Value::Str(s.clone()),
            Some(Value::Str16(u)) => Value::Str16(u.clone()),
            Some(Value::Num(x)) => Value::Str(js::num_to_string(*x)),
            Some(Value::Bool(b)) => Value::Str((if *b { "true" } else { "false" }).to_string()),
            _ => Value::Str(String::new()),
        }
    }

    /// flag(field) = value(field) === true.
    pub fn flag(&self, name: &str) -> bool {
        matches!(self.value(name), Some(Value::Bool(true)))
    }
}

impl<'a> Writer<'a> {
    /// The record a Vectorworks identity names (NNA_TIfc and a class), the first of them (write.ts's vwRecord).
    pub fn vw_record(&self, id: &str) -> Result<Option<&'a Value>, String> {
        Ok(arr(self.records_of(id)?).iter().find(|r| is_vw_name(&str_or_empty(r.get("name")))))
    }

    /// vwEntityOf: the IFC entity the identity record names (IFCSPACE for NNA_TIfcSpace), or none.
    pub fn vw_entity_of(&self, id: &str) -> Result<Option<String>, String> {
        Ok(self.vw_record(id)?.map(|r| vw_entity(&str_or_empty(r.get("name")))))
    }

    /// vwClassOf: the class the identity names, when the writer writes it.
    pub fn vw_class_of(&self, id: &str) -> Result<Option<&'static ClassKind>, String> {
        Ok(self.vw_entity_of(id)?.and_then(|e| class_named(&e)))
    }

    /// vwGuidOf: the GlobalId of the identity's IFC_UUID (a text of its own; an empty one or none gives none). A UUID
    /// takes its hex digits, as guidFor reads them; one with a lone surrogate reads the same, its surrogates being no hex.
    pub fn vw_guid_of(&mut self, id: &str) -> Result<Option<String>, String> {
        let uuid = match self.vw_record(id)? {
            Some(r) => field_value(r, "IFC_UUID").clone(),
            None => return Ok(None),
        };
        let text: String = match &uuid {
            Value::Str(s) if !s.is_empty() => s.clone(),
            Value::Str16(u) if !u.is_empty() => u.iter().filter_map(|c| char::from_u32(*c as u32)).collect(),
            _ => return Ok(None),
        };
        Ok(Some(self.guid_for(Some(&text))?))
    }

    /// keptGuid: the GlobalId an object brought in from an IFC keeps in its "IFC" record, when it is one.
    pub fn kept_guid(&self, id: &str) -> Result<Option<String>, String> {
        let record = arr(self.records_of(id)?).iter().find(|r| r.get("name").as_str() == Some("IFC"));
        Ok(match record.map(|r| field_value(r, "GlobalId")) {
            Some(Value::Str(s)) if is_guid(s) => Some(s.clone()),
            _ => None,
        })
    }

    /// keptFieldsOf: the non-empty text fields of the record `record_name`, by name (the last of a name's fields), or
    /// none when the object has no such record or it keeps no GlobalId. A text with a lone surrogate is handed over.
    pub fn kept_fields_of(&self, id: &str, record_name: &str) -> Result<Option<HashMap<String, String>>, String> {
        let record = match arr(self.records_of(id)?).iter().find(|r| r.get("name").as_str() == Some(record_name)) {
            Some(r) => r,
            None => return Ok(None),
        };
        let fields = arr(record.get("fields"));
        if !fields.iter().any(|f| f.get("name").as_str() == Some("GlobalId")) {
            return Ok(None);
        }
        let mut out = HashMap::default();
        for f in fields {
            let name = str_or_empty(f.get("name"));
            match f.get("value") {
                Value::Str(s) if !s.is_empty() => {
                    out.insert(name, s.clone());
                }
                Value::Str16(_) => return Err(to_typescript("a kept field with a lone surrogate")),
                _ => {}
            }
        }
        Ok(Some(out))
    }

    /// keptWholeOf: the whole an imported part is aggregated under ("IFC whole"), when its GlobalId reads and its class
    /// is one the writer writes.
    pub fn kept_whole_of(&self, id: &str) -> Result<Option<KeptWhole>, String> {
        let fields = match self.kept_fields_of(id, "IFC whole")? {
            Some(f) => f,
            None => return Ok(None),
        };
        let guid = fields.get("GlobalId").cloned().unwrap_or_default();
        if !is_guid(&guid) {
            return Ok(None);
        }
        Ok(kept_class_of(fields.get("Class").map(String::as_str)).map(|kind| KeptWhole { guid, fields, kind }))
    }

    /// keptClass: the class an object's "IFC" record keeps (its Class text), as the writer writes it.
    pub fn kept_class(&self, id: &str) -> Result<Option<&'static ClassKind>, String> {
        let record = arr(self.records_of(id)?).iter().find(|r| r.get("name").as_str() == Some("IFC"));
        Ok(match record.map(|r| field_value(r, "Class")) {
            Some(Value::Str(s)) => kept_class_of(Some(s)),
            _ => None,
        })
    }

    /// keptInTokens (write.ts): the kept PredefinedType (or ShapeType) written into `tokens` in the entity's slot. Returns
    /// the value that moves into the ObjectType, if any.
    pub fn kept_in_tokens(&self, entity: Option<&str>, tokens: &mut Vec<String>, kept: Option<&HashMap<String, String>>) -> Option<String> {
        let is2x3 = self.is2x3;
        let slot = predefined_slot_of(entity.unwrap_or("IFCBUILDINGELEMENTPROXY"), &self.input.version);
        let has_slot = slot.map_or(false, |s| s.at < tokens.len());
        // kept?.PredefinedType || kept?.ShapeType: an empty text is no value in JavaScript's `||`
        let predefined: Option<String> = kept.and_then(|k| ["PredefinedType", "ShapeType"].iter().filter_map(|n| k.get(*n)).find(|s| !s.is_empty()).cloned());
        let shape = if is2x3 { entity.filter(|e| !e.is_empty()).and_then(shape_type_of) } else { None };
        if let (Some((_, values)), Some(_)) = (shape, kept) {
            if let Some(p) = &predefined {
                if values.contains(&p.as_str()) {
                    set_first(tokens, format!(".{p}."));
                    return None;
                }
            }
            set_first(tokens, ".NOTDEFINED.".to_string());
            return predefined.filter(|p| p != "NOTDEFINED" && p != "USERDEFINED");
        }
        if let Some(p) = predefined {
            if let (true, Some(s)) = (has_slot, slot) {
                if s.values.contains(&p.as_str()) {
                    tokens[s.at] = format!(".{p}.");
                    return None;
                }
                if p != "NOTDEFINED" && p != "USERDEFINED" {
                    tokens[s.at] = ".USERDEFINED.".to_string();
                }
            }
            return if p != "NOTDEFINED" && p != "USERDEFINED" { Some(p) } else { None };
        }
        if let (Some(_), Some(s), true) = (kept, slot, has_slot) {
            tokens[s.at] = "$".to_string();
        }
        None
    }

    /// wholeElementOf (write.ts): a whole written as an element with no shape of its own, in the class it kept, with
    /// the attributes it kept in their slots. Adds its line and returns its id.
    pub fn whole_element_of(&mut self, group: &KeptWhole, place: &str) -> String {
        let kind = group.kind;
        let entity = if self.is2x3 { kind.entity_2x3.unwrap_or(kind.entity) } else { kind.entity };
        let tail_text = if self.is2x3 { kind.tail_2x3 } else { kind.tail };
        let mut tokens: Vec<String> = tail_text.split(',').skip(1).map(String::from).collect();
        let moved = self.kept_in_tokens(Some(entity), &mut tokens, Some(&group.fields));
        let type_out = group.fields.get("ObjectType").cloned().or(moved);
        let name = group.fields.get("Name").map(|n| step_string(n)).unwrap_or_else(|| "$".to_string());
        let description = group.fields.get("Description").map(|n| step_string(n)).unwrap_or_else(|| "$".to_string());
        let tag = group.fields.get("Tag").map(|n| step_string(n)).unwrap_or_else(|| "$".to_string());
        let tail = if tokens.is_empty() { String::new() } else { format!(",{}", tokens.join(",")) };
        let type_text = match type_out {
            Some(t) if !t.is_empty() => step_string(&t),
            _ => "$".to_string(),
        };
        let root = self.root(&group.guid);
        self.used_guids.insert(group.guid.clone());
        self.add(&format!("{entity}({root},{name},{description},{type_text},{place},$,{tag}{tail})"))
    }

    /// guidOf (write.ts): the GlobalId an object's element takes: its kept GlobalId, else its identity's, else one from
    /// its id (the pool's bytes when the id is no UUID). Each is used once. The identity's GUID is read before the kept
    /// one is checked, as the TypeScript does, so the pool is drawn the same way.
    pub fn guid_of(&mut self, id: &str) -> Result<String, String> {
        let kept = self.kept_guid(id)?;
        let vw = self.vw_guid_of(id)?;
        let guid = match kept {
            Some(k) if !self.used_guids.contains(&k) => k,
            _ => match vw {
                Some(v) if !self.used_guids.contains(&v) => v,
                _ => self.guid_for(Some(id))?,
            },
        };
        self.used_guids.insert(guid.clone());
        Ok(guid)
    }

    /// onceKeyOf (write.ts): the key of the one element an imported object is part of (its kept GlobalId and its records,
    /// as JSON), or none for an object that is not an imported element of its own. Returned as UTF-16 units.
    pub fn once_key_of(&self, id: &str) -> Result<Option<Vec<u16>>, String> {
        if self.wall_of.contains_key(id) || self.spaces.contains_key(id) {
            return Ok(None);
        }
        let guid = match self.kept_guid(id)? {
            Some(g) => g,
            None => return Ok(None),
        };
        let object = self.object_of(id)?;
        if truthy(object.get("insertion")) || object.get("type").as_f64() == Some(68.0) {
            return Ok(None);
        }
        if truthy(self.wall_info_of(id)?) || truthy(self.slab_info_of(id)?) {
            return Ok(None);
        }
        let records = self.records_of(id)?;
        let mut key = units(&guid);
        key.push(b'/' as u16);
        let json_value = json_of(records).unwrap_or(J::Null);
        json::stringify(&json_value, &mut key);
        Ok(Some(key))
    }

    /// The pieces loop (write.ts, about lines 500 to 530): each mesh of a chosen layer is filed under the key of its
    /// object (its kept whole's first part, its part, or its object), and a door or window set in a wall is filed under
    /// the wall (wallOf). Run before the identity steps, as the TypeScript runs it before its probe.
    pub fn pieces(&mut self) -> Result<(), String> {
        let input: &'a IfcInput = self.input;
        for m in &input.meshes {
            if !input.layer_ids.iter().any(|l| *l == m.layer_id) || m.triangles.len() < 9 {
                continue;
            }
            self.file_piece(m)?;
        }
        Ok(())
    }

    fn file_piece(&mut self, m: &'a MeshIn) -> Result<(), String> {
        let part = m.part_id.as_deref().filter(|p| !p.is_empty());
        let guid = match part {
            Some(p) => self.kept_guid(p)?,
            None => None,
        };
        let whole = guid.map(|g| format!("{}/{}", m.object_id, g));
        if let Some(w) = &whole {
            if !self.first_of.contains_key(w) {
                self.first_of.insert(w.clone(), part.unwrap_or("").to_string());
            }
        }
        let first = whole.as_ref().and_then(|w| self.first_of.get(w).cloned()).filter(|s| !s.is_empty());
        let own = first.or_else(|| part.map(String::from)).unwrap_or_else(|| m.object_id.clone());
        let parent = self.object_of(&own)?.get("parentId").as_str().map(String::from);
        // `m.insertId || (parent && spaces.has(parent) ? parent : own)`: an empty insertId is no insertion
        let key = match m.insert_id.as_deref().filter(|i| !i.is_empty()) {
            Some(i) => i.to_string(),
            None => match parent {
                Some(p) if !p.is_empty() && self.spaces.contains_key(p.as_str()) => p,
                _ => own.clone(),
            },
        };
        if let Some(i) = m.insert_id.as_deref().filter(|i| !i.is_empty()) {
            if !self.wall_of.contains_key(i) {
                self.wall_order.push(i.to_string());
            }
            self.wall_of.insert(i.to_string(), own.clone());
        }
        let layer = match self.by_layer.iter().position(|(l, _)| *l == m.layer_id) {
            Some(i) => i,
            None => {
                self.by_layer.push((m.layer_id.clone(), Vec::new()));
                self.piece_at.push(HashMap::default());
                self.by_layer.len() - 1
            }
        };
        // each key's place in its layer's list, so filing a piece is not a walk of the list (a drawing of 10,000 objects
        // with a mesh each spent most of op 100's time there)
        let objects = &mut self.by_layer[layer].1;
        match self.piece_at[layer].get(&key) {
            Some(&i) => objects[i].1.push(m),
            None => {
                self.piece_at[layer].insert(key.clone(), objects.len());
                objects.push((key, vec![m]));
            }
        }
        Ok(())
    }
}

/// The class a kept Class text is written as (keptClassOf): its upper-case name with a StandardCase or ElementedCase
/// suffix dropped, looked up in CLASSES and KEPT_ONLY.
pub fn kept_class_of(value: Option<&str>) -> Option<&'static ClassKind> {
    let upper = value?.to_uppercase();
    let stem = upper.strip_suffix("STANDARDCASE").or_else(|| upper.strip_suffix("ELEMENTEDCASE")).unwrap_or(&upper);
    class_named(stem)
}

/// Sets tokens[0], as the TypeScript's assignment does on an array that may be empty (it grows by one).
fn set_first(tokens: &mut Vec<String>, value: String) {
    if tokens.is_empty() {
        tokens.push(value);
    } else {
        tokens[0] = value;
    }
}

/// The identity ids a probe asks about.
fn ids_of(input: &Value) -> Vec<String> {
    arr(input.get("ids")).iter().map(str_or_empty).collect()
}

/// A list of text Values sorted by UTF-16 units (a probe's object, as its pairs).
fn pairs_value(pairs: &mut Vec<(String, String)>) -> Value {
    pairs.sort_by(|a, b| units(&a.0).cmp(&units(&b.0)));
    Value::Arr(pairs.iter().map(|(k, v)| Value::Arr(vec![Value::Str(k.clone()), Value::Str(v.clone())])).collect())
}

fn opt_text(v: Option<&str>) -> Value {
    match v {
        Some(s) => Value::Str(s.to_string()),
        None => Value::Null,
    }
}

/// A HashMap's pairs, as a probe returns a kept object.
fn map_pairs(m: &HashMap<String, String>) -> Value {
    let mut pairs: Vec<(String, String)> = m.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
    pairs_value(&mut pairs)
}

/// A text as a probe returns it: a string, or a Str16 when it has a lone surrogate.
fn text_value(u: &[u16]) -> Value {
    match String::from_utf16(u) {
        Ok(s) => Value::Str(s),
        Err(_) => Value::Str16(u.to_vec()),
    }
}

/// The identity probes (ops 66 to 77 in write.rs's dispatcher): each runs one identity step per id (in order, on one
/// writer, so the GUID pool and the used GUIDs carry on as the TypeScript's do) and returns the step's results.
pub fn probe_props(op: u32, input: &Value, w: &mut Writer<'_>) -> Result<Value, String> {
    match op {
        66 => {
            let mut out = Vec::new();
            for id in ids_of(input) {
                let entity = w.vw_entity_of(&id)?;
                let class = w.vw_class_of(&id)?;
                out.push(Value::Arr(vec![opt_text(entity.as_deref()), opt_text(class.map(|c| c.entity))]));
            }
            Ok(Value::Arr(out))
        }
        67 => {
            let mut out = Vec::new();
            for id in ids_of(input) {
                out.push(match w.vw_guid_of(&id)? {
                    Some(g) => Value::Str(g),
                    None => Value::Null,
                });
            }
            Ok(Value::Arr(out))
        }
        68 => {
            let mut out = Vec::new();
            for id in ids_of(input) {
                out.push(opt_text(w.kept_guid(&id)?.as_deref()));
            }
            Ok(Value::Arr(out))
        }
        69 => {
            let record = str_or_empty(input.get("recordName"));
            let mut out = Vec::new();
            for id in ids_of(input) {
                out.push(match w.kept_fields_of(&id, &record)? {
                    Some(m) => map_pairs(&m),
                    None => Value::Null,
                });
            }
            Ok(Value::Arr(out))
        }
        70 => {
            let out = arr(input.get("values"))
                .iter()
                .map(|v| match v {
                    Value::Str(s) => opt_text(kept_class_of(Some(s)).map(|c| c.entity)),
                    _ => Value::Null,
                })
                .collect();
            Ok(Value::Arr(out))
        }
        71 => {
            let mut out = Vec::new();
            for id in ids_of(input) {
                out.push(opt_text(w.kept_class(&id)?.map(|c| c.entity)));
            }
            Ok(Value::Arr(out))
        }
        72 => {
            let mut out = Vec::new();
            for case in arr(input.get("cases")) {
                let entity = case.get("entity").as_str().map(String::from);
                let mut tokens: Vec<String> = arr(case.get("tokens")).iter().map(str_or_empty).collect();
                let kept: Option<HashMap<String, String>> = match case.get("kept") {
                    Value::Obj(entries) => Some(
                        entries
                            .iter()
                            .filter_map(|(k, v)| v.as_str().map(|s| (k.as_str().to_string(), s.to_string())))
                            .collect(),
                    ),
                    _ => None,
                };
                let moved = w.kept_in_tokens(entity.as_deref(), &mut tokens, kept.as_ref());
                out.push(Value::Obj(
                    rodeo_format::Obj::new()
                        .set("moved", opt_text(moved.as_deref()))
                        .set("tokens", Value::Arr(tokens.into_iter().map(Value::Str).collect()))
                        .0,
                ));
            }
            Ok(Value::Arr(out))
        }
        73 => {
            let mut out = Vec::new();
            for id in ids_of(input) {
                out.push(match w.kept_whole_of(&id)? {
                    Some(g) => {
                        let mut pairs: Vec<(String, String)> = g.fields.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
                        Value::Obj(
                            rodeo_format::Obj::new()
                                .set("guid", g.guid.clone())
                                .set("fields", pairs_value(&mut pairs))
                                .set("entity", g.kind.entity)
                                .0,
                        )
                    }
                    None => Value::Null,
                });
            }
            Ok(Value::Arr(out))
        }
        74 => {
            let mut out = Vec::new();
            for id in ids_of(input) {
                out.push(match w.once_key_of(&id)? {
                    Some(key) => text_value(&key),
                    None => Value::Null,
                });
            }
            Ok(Value::Arr(out))
        }
        75 => {
            let place = str_or_empty(input.get("place"));
            let mut out = Vec::new();
            for id in ids_of(input) {
                out.push(match w.kept_whole_of(&id)? {
                    Some(g) => Value::Str(w.whole_element_of(&g, &place)),
                    None => Value::Null,
                });
            }
            Ok(Value::Arr(out))
        }
        76 => {
            let mut out = Vec::new();
            for id in ids_of(input) {
                out.push(Value::Str(w.guid_of(&id)?));
            }
            Ok(Value::Arr(out))
        }
        77 => {
            let mut wall: Vec<(String, String)> = w.wall_of.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
            let mut first: Vec<(String, String)> = w.first_of.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
            let layers = Value::Arr(
                w.by_layer
                    .iter()
                    .map(|(layer, keys)| {
                        Value::Arr(vec![
                            Value::Str(layer.clone()),
                            Value::Arr(keys.iter().map(|(k, ms)| Value::Arr(vec![Value::Str(k.clone()), Value::Num(ms.len() as f64)])).collect()),
                        ])
                    })
                    .collect(),
            );
            Ok(Value::Obj(
                rodeo_format::Obj::new()
                    .set("wallOf", pairs_value(&mut wall))
                    .set("firstOf", pairs_value(&mut first))
                    .set("byLayer", layers)
                    .0,
            ))
        }
        _ => Err(format!("no identity operation {op}")),
    }
}

/// The Space API probe (op 78): each call (has, value, num, text, flag) on the fields given, in order.
pub fn probe_space(input: &Value) -> Value {
    let fields: Vec<FieldIn> = arr(input.get("fields")).iter().map(|f| FieldIn {
        name: f.get("name").as_str().unwrap_or(""),
        kind: None,
        value: f.get("value"),
    }).collect();
    let api = SpaceApi { fields: &fields };
    Value::Arr(
        arr(input.get("calls"))
            .iter()
            .map(|c| {
                let name = str_or_empty(c.get("name"));
                match c.get("method").as_str().unwrap_or("") {
                    "has" => Value::Bool(api.has(&name)),
                    "value" => match api.value(&name) {
                        Some(v) => v.clone(),
                        None => Value::Null,
                    },
                    "num" => Value::Num(api.num(&name)),
                    "text" => match api.text(&name) {
                        Value::Str(s) => Value::Str(s),
                        other => other,
                    },
                    _ => Value::Bool(api.flag(&name)),
                }
            })
            .collect(),
    )
}
