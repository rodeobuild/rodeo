//! ../src/write.ts in Rust, slice 6d part 3 (spaces, grids, sizes and openings' cut-outs): spaceElement (a Space as an
//! IfcSpace), identifiedSpace (a plug-in object named an IfcSpace), keptSpaceElement (an element an IFC file brought in as
//! an IfcSpace), gridElementOf (a grid plug-in object as an IfcGrid), dimsOf, sizeOf, heightNames, widthNames, vwDoor and
//! cutOf (a door's or window's size and the area it cuts), and cutsIn (the cut-outs per wall, in the order write.ts's Map
//! keeps). The plug-in name tests are CLASSES' `test` regular expressions (plugin_class), ASCII-case-insensitive as JS's
//! /i is for these patterns. Each method writes the same lines in the same order as write.ts; the probes (91 to 99) are at
//! the end.

use std::cmp::Ordering;
use crate::fx::HashMap;
use std::f64::consts::PI;

use crate::write::step_string;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::num;
use crate::vwx_space::{self, Field, F_AREA, F_BASE_FINISH, F_CEILING_FINISH, F_EAST_FINISH, F_FLOOR_ELEVATION, F_FLOOR_FINISH, F_GROSS_AREA, F_GROSS_PERIMETER, F_GROSS_VOLUME, F_HEIGHT, F_NORTH_FINISH, F_NUMBER, F_PERIMETER, F_PROPOSED_AREA, F_SOUTH_FINISH, F_VOLUME, F_WEST_FINISH};
use crate::write::{arr, field_in, prism_triangles, real, space_fields, truthy, FieldIn, GridLineIn, MeshIn, SpaceIn, Writer};
use crate::write_props::{SpaceApi, CLASSES, ClassKind};

/// SPACE_TYPES[version].values (ifcPredefined.ts): the space types each IFC version lists.
fn space_type_values(version: &str) -> &'static [&'static str] {
    match version {
        "2x3" => &["INTERNAL", "EXTERNAL", "NOTDEFINED"],
        "4x3" => &["BERTH", "EXTERNAL", "GFA", "INTERNAL", "PARKING", "SPACE", "USERDEFINED", "NOTDEFINED"],
        _ => &["SPACE", "PARKING", "GFA", "INTERNAL", "EXTERNAL", "USERDEFINED", "NOTDEFINED"],
    }
}

/// The name patterns of CLASSES' `test` regular expressions (write.ts's lines 167 to 176), by entity.
fn class_patterns(entity: &str) -> &'static [&'static str] {
    match entity {
        "IFCCURTAINWALL" => &["curtain"],
        "IFCWALL" => &["wall"],
        "IFCSLAB" => &["slab", "floor"],
        "IFCROOF" => &["roof"],
        "IFCDOOR" => &["door"],
        "IFCWINDOW" => &["window"],
        "IFCSTAIR" => &["stair"],
        "IFCCOLUMN" => &["column", "pillar"],
        "IFCBEAM" => &["beam", "joist"],
        "IFCRAILING" => &["railing", "handrail"],
        _ => &[],
    }
}

/// CLASSES.find(c => c.test.test(name)): the first class whose pattern the plug-in name contains (ASCII case-insensitive).
pub fn plugin_class(name: &str) -> Option<&'static ClassKind> {
    let lower = name.to_ascii_lowercase();
    CLASSES.iter().find(|c| class_patterns(c.entity).iter().any(|p| lower.contains(p)))
}

/// A record's text as JavaScript reads a name: text, or "" for nothing; a text with a lone surrogate goes to the TypeScript.
fn text_at(v: &Value) -> Result<String, String> {
    match v {
        Value::Str(s) => Ok(s.clone()),
        Value::Str16(_) => Err(to_typescript("a text with a lone surrogate")),
        _ => Ok(String::new()),
    }
}

/// The name of the first parametric record (`recordsOf(id).find(r => r.parametric)?.name`), or None with none.
pub(crate) fn parametric_name(records: &Value) -> Option<String> {
    arr(records).iter().find(|r| truthy(r.get("parametric"))).and_then(|r| r.get("name").as_str().map(String::from))
}

/// The fields of the first parametric record (`recordsOf(id).find(r => r.parametric)?.fields ?? []`).
pub(crate) fn parametric_fields(records: &Value) -> Vec<FieldIn<'_>> {
    match arr(records).iter().find(|r| truthy(r.get("parametric"))) {
        Some(r) => arr(r.get("fields")).iter().map(field_in).collect(),
        None => Vec::new(),
    }
}

/// `typeof v === "number" && Number.isFinite(v) && v > 0` on the value of the first field of `name`.
fn first_positive(fields: &[FieldIn], name: &str) -> Option<f64> {
    match fields.iter().find(|f| f.name == name).map(|f| &f.value) {
        Some(Value::Num(x)) if x.is_finite() && *x > 0.0 => Some(*x),
        _ => None,
    }
}

/// An object's x and y (a point of an insertion or a shape), NaN where there is none.
fn pt_of(v: &Value) -> (f64, f64) {
    (num(v.get("x")), num(v.get("y")))
}

fn finite_pt(p: (f64, f64)) -> bool {
    p.0.is_finite() && p.1.is_finite()
}

/// `x ?? fallback` for a number field: the number when it is one, else the fallback (nullish only).
fn nullish_num(v: &Value, fallback: f64) -> f64 {
    match v {
        Value::Undefined | Value::Null => fallback,
        other => num(other),
    }
}

/// `((o.turned ?? 0) * Math.PI) / 180`: an object's turn in radians.
fn turn_of(turned: &Value) -> f64 {
    (nullish_num(turned, 0.0) * PI) / 180.0
}

/// `digits` is a run of ASCII digits (`/^\d+$/`).
fn is_digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

/// Whether an arc is a whole circle of its radius (the test gridElementOf makes of an arc): its sweep is 360 degrees and its
/// two radii are the same.
fn is_round_circle(sh: &Value) -> bool {
    let sweep = nullish_num(sh.get("sweepAngle"), 0.0);
    let rx = nullish_num(sh.get("rx"), 0.0);
    let ry = nullish_num(sh.get("ry"), -1.0);
    (sweep.abs() - 360.0).abs() < 1e-9 && (rx - ry).abs() <= 1e-9 * js::max(1.0, rx)
}

/// A Space's text of a field, trimmed (`sp.text(field).trim()`); a lone surrogate goes to the TypeScript.
pub(crate) fn space_trimmed(api: &SpaceApi, name: &str) -> Result<String, String> {
    match api.text(name) {
        Value::Str(s) => Ok(js::trim(&s).to_string()),
        _ => Err(to_typescript("a text with a lone surrogate")),
    }
}

/// The version's name as the writer keeps it.
fn is_2x3_name(is2x3: bool) -> &'static str {
    if is2x3 {
        "2x3"
    } else {
        "4"
    }
}

/// A door's or window's height or width names (heightNames and widthNames).
fn height_names_of(vw_door: bool, entity: &str) -> Vec<&'static str> {
    if entity == "IFCDOOR" {
        if vw_door {
            vec!["Height", "DoorHeight"]
        } else {
            vec!["DoorHeight", "Height"]
        }
    } else {
        vec!["Height"]
    }
}

fn width_names_of(vw_door: bool, entity: &str) -> Vec<&'static str> {
    if entity == "IFCDOOR" {
        if vw_door {
            vec!["Width", "DoorWidth"]
        } else {
            vec!["DoorWidth", "Width"]
        }
    } else {
        vec!["Width"]
    }
}

/// dimsOf's first positive value among `names` (the first field of each name, in order).
fn pick_size(fields: &[FieldIn], names: &[&str]) -> Option<f64> {
    names.iter().find_map(|n| first_positive(fields, n))
}

impl<'a> Writer<'a> {
    /// The plug-in name of an object's parametric record (its records as the entry gives them).
    fn plugin_of(&self, id: &str) -> Result<Option<String>, String> {
        Ok(parametric_name(self.records_of(id)?))
    }

    /// A Space's pieces on one layer, by its id (`byLayer.get(layer)?.get(id) ?? []`).
    pub fn pieces_of(&self, layer: &str, id: &str) -> Vec<&'a MeshIn> {
        match self.by_layer.iter().find(|(l, _)| l == layer) {
            Some((_, objects)) => objects.iter().find(|(k, _)| k == id).map(|(_, ms)| ms.clone()).unwrap_or_default(),
            None => Vec::new(),
        }
    }

    /// IFCPROPERTYSINGLEVALUE(name,$,value,$) (write.ts's single).
    fn single(&mut self, field: &str, value: &str) -> String {
        self.add(&format!("IFCPROPERTYSINGLEVALUE({},$,{value},$)", step_string(field)))
    }

    /// relate(set) in write.ts: an IFCRELDEFINESBYPROPERTIES over `object` (its GlobalId from the pool).
    fn relate(&mut self, object: &str, set: &str) -> Result<(), String> {
        let g = self.guid_for(None)?;
        let root = self.root(&g);
        self.add(&format!("IFCRELDEFINESBYPROPERTIES({root},$,$,({object}),{set})"));
        Ok(())
    }

    /// spaceElement (write.ts): a Space as an IfcSpace at `storey_place`, from `elevation`: its body (its pieces' face sets,
    /// else a prism of its boundary from its floor up by its height), its place, its Pset_SpaceCommon, its
    /// Qto_SpaceBaseQuantities (the finite quantities only) and its Pset_SpaceCoveringRequirements, then its own property sets.
    pub fn space_element(&mut self, sp: &'a SpaceIn, pieces: &[&'a MeshIn], storey_place: &str, elevation: f64) -> Result<String, String> {
        if sp.fields.iter().any(|f| matches!(f.get("value"), Value::Str16(_))) {
            return Err(to_typescript("a Space with a lone surrogate in a field"));
        }
        let mut items: Vec<String> = Vec::new();
        for m in pieces {
            if let Some(set) = self.tessellate(&m.triangles, elevation, 0.0, 0.0, 0.0) {
                let style = self.style_of(m);
                self.add(&format!("IFCSTYLEDITEM({set},({style}),$)"));
                items.push(set);
            }
        }
        let fields: Vec<Field> = space_fields(sp);
        let list = sp.field_list();
        let api = SpaceApi { fields: list.as_slice() };
        if items.is_empty() {
            if let Some(ring) = sp.ring.as_ref() {
                if let Some((bottom, top)) = vwx_space::volume_span(elevation + api.num(F_FLOOR_ELEVATION), api.num(F_HEIGHT)) {
                    let prism = prism_triangles(ring, bottom, top);
                    if let Some(set) = self.tessellate(&prism, elevation, 0.0, 0.0, 0.0) {
                        items.push(set);
                    }
                }
            }
        }
        let shape = if items.is_empty() {
            "$".to_string()
        } else {
            let body = self.body.clone();
            let rep_type = self.rep_type();
            let rep = self.add(&format!("IFCSHAPEREPRESENTATION({body},'Body','{rep_type}',({}))", items.join(",")));
            self.add(&format!("IFCPRODUCTDEFINITIONSHAPE($,$,({rep}))"))
        };
        let placement = self.placement.clone();
        let place = self.add(&format!("IFCLOCALPLACEMENT({storey_place},{placement})"));
        let number = space_trimmed(&api, F_NUMBER)?;
        let name = vwx_space::name_of(&fields);
        let plugin = self.plugin_of(&sp.id)?.unwrap_or_else(|| "Space".to_string());
        // IfcSpace: its number (or its name) as its Name, its name as its LongName, interior, its floor's height;
        // its ninth attribute is a space type in IFC4, the interior-or-exterior value in IFC2X3
        let floor_height = api.num(F_FLOOR_ELEVATION);
        let floor = if api.has(F_FLOOR_ELEVATION) && floor_height.is_finite() { real(floor_height) } else { "$".to_string() };
        let kind = if self.is2x3 { ".INTERNAL." } else { ".SPACE." };
        let label = if !number.is_empty() {
            number.clone()
        } else if !name.is_empty() {
            name.clone()
        } else {
            "Space".to_string()
        };
        let g = self.guid_for(Some(&sp.id))?;
        let root = self.root(&g);
        let long_name = if name.is_empty() { "$".to_string() } else { step_string(&name) };
        let space = self.add(&format!(
            "IFCSPACE({root},{},$,{},{place},{shape},{long_name},.ELEMENT.,{kind},{floor})",
            step_string(&label),
            step_string(&plugin)
        ));

        // Pset_SpaceCommon: its number, and its proposed area as its net planned area (when finite). Rodeo's rooms say
        // nothing of being external, so IsExternal is left out rather than written as false
        let mut common: Vec<String> = Vec::new();
        if !number.is_empty() {
            let v = format!("IFCLABEL({})", step_string(&number));
            common.push(self.single("Reference", &v));
        }
        let units = self.input.units.clone();
        let units = units.as_deref();
        let planned = vwx_space::measured(&fields, F_PROPOSED_AREA, units);
        if planned > 0.0 && planned.is_finite() {
            let v = format!("IFCAREAMEASURE({})", real(planned / 1e6));
            common.push(self.single("NetPlannedArea", &v));
        }
        // a property set holds at least one property, so a room with neither has no set
        if !common.is_empty() {
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            let set = self.add(&format!("IFCPROPERTYSET({root},'Pset_SpaceCommon',$,({}))", common.join(",")));
            self.relate(&space, &set)?;
        }

        // Qto_SpaceBaseQuantities: areas in m², volumes in m³, lengths in mm (the file's units); one with no finite value is left out
        let sized: [(&str, &str, f64); 7] = [
            ("IFCQUANTITYAREA", "NetFloorArea", vwx_space::measured(&fields, F_AREA, units) / 1e6),
            ("IFCQUANTITYAREA", "GrossFloorArea", vwx_space::measured(&fields, F_GROSS_AREA, units) / 1e6),
            ("IFCQUANTITYLENGTH", "NetPerimeter", api.num(F_PERIMETER)),
            ("IFCQUANTITYLENGTH", "GrossPerimeter", api.num(F_GROSS_PERIMETER)),
            ("IFCQUANTITYVOLUME", "NetVolume", vwx_space::measured(&fields, F_VOLUME, units) / 1e9),
            ("IFCQUANTITYVOLUME", "GrossVolume", vwx_space::measured(&fields, F_GROSS_VOLUME, units) / 1e9),
            ("IFCQUANTITYLENGTH", "Height", api.num(F_HEIGHT)),
        ];
        let mut quantities: Vec<String> = Vec::new();
        for (entity, qname, v) in sized {
            if v.is_finite() {
                quantities.push(self.quantity(entity, qname, &real(v)));
            }
        }
        if !quantities.is_empty() {
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            let set = self.add(&format!("IFCELEMENTQUANTITY({root},'Qto_SpaceBaseQuantities',$,$,({}))", quantities.join(",")));
            self.relate(&space, &set)?;
        }

        // Pset_SpaceCoveringRequirements: each finish that has a value; the wall finishes joined where they differ
        let mut walls: Vec<String> = Vec::new();
        for f in [F_NORTH_FINISH, F_EAST_FINISH, F_SOUTH_FINISH, F_WEST_FINISH] {
            let t = space_trimmed(&api, f)?;
            if !t.is_empty() && !walls.contains(&t) {
                walls.push(t);
            }
        }
        let coverings: [(&str, String); 4] = [
            ("FloorCovering", space_trimmed(&api, F_FLOOR_FINISH)?),
            ("WallCovering", walls.join(", ")),
            ("CeilingCovering", space_trimmed(&api, F_CEILING_FINISH)?),
            ("SkirtingBoardCovering", space_trimmed(&api, F_BASE_FINISH)?),
        ];
        let mut covered: Vec<String> = Vec::new();
        for (field, v) in coverings.iter() {
            if !v.is_empty() {
                let value = format!("IFCLABEL({})", step_string(v));
                covered.push(self.single(field, &value));
            }
        }
        if !covered.is_empty() {
            let g = self.guid_for(None)?;
            let root = self.root(&g);
            let set = self.add(&format!("IFCPROPERTYSET({root},'Pset_SpaceCoveringRequirements',$,({}))", covered.join(",")));
            self.relate(&space, &set)?;
        }

        self.property_sets(&sp.id, &space)?;
        Ok(space)
    }

    /// identifiedSpace (write.ts): a plug-in object its identity record names an IfcSpace, as an IfcSpace with no body, at
    /// its insertion point and turned as it is (the storey's place when it has no insertion, or its numbers are not finite).
    pub fn identified_space(&mut self, id: &str, storey_place: &str) -> Result<String, String> {
        let o = self.object_of(id)?;
        self.identified_space_of(o, id, storey_place)
    }

    /// identifiedSpace on the object the caller gives: writeIfcInner passes the layer's own copy of the object (identifiedOn
    /// holds objects(layerId)'s), which is not the entry's copy in a made-up input; its records still come from the id.
    pub fn identified_space_of(&mut self, o: &'a Value, id: &str, storey_place: &str) -> Result<String, String> {
        let plugin = self.plugin_of(id)?.unwrap_or_default();
        let turn = turn_of(o.get("turned"));
        let placement = self.placement.clone();
        let at = o.get("insertion");
        let origin = match at {
            Value::Obj(_) if finite_pt(pt_of(at)) && turn.is_finite() => {
                let (x, y) = pt_of(at);
                let point = self.add(&format!("IFCCARTESIANPOINT(({},{},0.))", real(x), real(y)));
                let dir_z = self.add("IFCDIRECTION((0.,0.,1.))");
                let dir_x = self.add(&format!("IFCDIRECTION(({},{},0.))", real(js::cos(turn)), real(js::sin(turn))));
                self.add(&format!("IFCAXIS2PLACEMENT3D({point},{dir_z},{dir_x})"))
            }
            _ => placement,
        };
        let place = self.add(&format!("IFCLOCALPLACEMENT({storey_place},{origin})"));
        let oname = text_at(o.get("name"))?;
        let label = if !oname.is_empty() {
            oname
        } else if !plugin.is_empty() {
            plugin.clone()
        } else {
            "Space".to_string()
        };
        let plugin_part = if plugin.is_empty() { "$".to_string() } else { step_string(&plugin) };
        // IFC2X3 makes an IfcSpace's interior-or-exterior value required, so it is .NOTDEFINED. there; IFC4's predefined type is optional
        let kind = if self.is2x3 { ".NOTDEFINED." } else { "$" };
        let g = self.guid_of(id)?;
        let root = self.root(&g);
        let space = self.add(&format!("IFCSPACE({root},{},$,{plugin_part},{place},$,$,.ELEMENT.,{kind},$)", step_string(&label)));
        self.property_sets(id, &space)?;
        Ok(space)
    }

    /// keptSpaceElement (write.ts): an element an IFC file brought in as an IfcSpace, with its body `shape` at `place`, and
    /// the attributes it kept in their own slots (Name, Description, LongName, ElevationWithFlooring and its space type).
    pub fn kept_space_element(&mut self, id: &str, shape: &str, place: &str) -> Result<String, String> {
        let kept: HashMap<String, String> = self.kept_fields_of(id, "IFC")?.unwrap_or_default();
        let object_name = text_at(self.object_of(id)?.get("name"))?;
        let numbered = |base: &str| -> bool {
            object_name == base || (object_name.starts_with(&format!("{base} ")) && is_digits(&object_name[base.len() + 1..]))
        };
        let nonempty = |k: &str| kept.get(k).filter(|s| !s.is_empty());
        let kept_name = nonempty("Name");
        let name = match kept_name {
            Some(n) if numbered(n) => step_string(n),
            None if numbered(kept.get("Class").map(String::as_str).unwrap_or("")) => "$".to_string(),
            _ => step_string(if object_name.is_empty() { "Space" } else { &object_name }),
        };
        let description = nonempty("Description").map(|s| step_string(s)).unwrap_or_else(|| "$".to_string());
        let long_name = nonempty("LongName").map(|s| step_string(s)).unwrap_or_else(|| "$".to_string());
        let elevation = match nonempty("ElevationWithFlooring") {
            Some(e) if js::to_number(e).is_finite() => real(js::to_number(e)),
            _ => "$".to_string(),
        };
        let values = space_type_values(is_2x3_name(self.is2x3));
        let candidate: String = nonempty("PredefinedType").or_else(|| nonempty("InteriorOrExteriorSpace")).cloned().unwrap_or_default();
        let listed = values.contains(&candidate.as_str());
        let mut type_out: Option<String> = kept.get("ObjectType").cloned();
        if !candidate.is_empty() && !listed && candidate != "NOTDEFINED" && candidate != "USERDEFINED" && type_out.is_none() {
            type_out = Some(candidate.clone());
        }
        let enum_value = if listed {
            format!(".{candidate}.")
        } else if self.is2x3 {
            ".NOTDEFINED.".to_string()
        } else if !candidate.is_empty() {
            ".USERDEFINED.".to_string()
        } else {
            "$".to_string()
        };
        let type_part = match type_out.as_deref().filter(|s| !s.is_empty()) {
            Some(t) => step_string(t),
            None => "$".to_string(),
        };
        let g = self.guid_of(id)?;
        let root = self.root(&g);
        let space = self.add(&format!("IFCSPACE({root},{name},{description},{type_part},{place},{shape},{long_name},.ELEMENT.,{enum_value},{elevation})"));
        self.property_sets(id, &space)?;
        Ok(space)
    }

    /// An IfcGridAxis over a two-point polyline (write.ts's axis): the two points, the polyline, then the axis.
    fn axis_of(&mut self, p: (f64, f64), q: (f64, f64)) -> String {
        let pp = self.add(&format!("IFCCARTESIANPOINT(({},{}))", real(p.0), real(p.1)));
        let qq = self.add(&format!("IFCCARTESIANPOINT(({},{}))", real(q.0), real(q.1)));
        let curve = self.add(&format!("IFCPOLYLINE(({pp},{qq}))"));
        self.add(&format!("IFCGRIDAXIS($,{curve},.T.)"))
    }

    /// gridOf (write.ts): the IfcGrid over its axes, in the storey's own frame, with its property sets.
    fn grid_of(&mut self, id: &str, storey_place: &str, label: &str, plugin: &str, u: &[String], v: &[String]) -> Result<String, String> {
        let placement = self.placement.clone();
        let grid_place = self.add(&format!("IFCLOCALPLACEMENT({storey_place},{placement})"));
        let g = self.guid_of(id)?;
        let root = self.root(&g);
        // IFC2X3's grid ends at its WAxes; IFC4 and IFC4X3 add a predefined type, which is left out
        let tail = if self.is2x3 { "$" } else { "$,$" };
        let plugin_part = if plugin.is_empty() { "$".to_string() } else { step_string(plugin) };
        let grid = self.add(&format!(
            "IFCGRID({root},{},$,{plugin_part},{grid_place},$,({}),({}),{tail})",
            step_string(label),
            u.join(","),
            v.join(",")
        ));
        self.property_sets(id, &grid)?;
        Ok(grid)
    }

    /// linesGrid (write.ts): a layer's own grid lines as one IfcGrid with their labels as its axes' tags, the ones running
    /// the first one's way (to within 45 degrees) its UAxes and the others its VAxes. None when they all run one way.
    pub fn lines_grid(&mut self, axes: &[GridLineIn], storey_place: &str) -> Result<Option<String>, String> {
        let way = |a: &GridLineIn| -> (f64, f64) {
            let (p, q) = (a.points[0], a.points[a.points.len() - 1]);
            (q.0 - p.0, q.1 - p.1)
        };
        let first = way(&axes[0]);
        let along: Vec<bool> = axes
            .iter()
            .map(|a| {
                let w = way(a);
                (first.0 * w.1 - first.1 * w.0).abs() <= (first.0 * w.0 + first.1 * w.1).abs()
            })
            .collect();
        if along.iter().all(|&a| a) {
            return Ok(None);
        }
        let (mut u, mut v): (Vec<String>, Vec<String>) = (Vec::new(), Vec::new());
        for (a, &along) in axes.iter().zip(&along) {
            let points: Vec<String> = a.points.iter().map(|p| self.add(&format!("IFCCARTESIANPOINT(({},{}))", real(p.0), real(p.1)))).collect();
            let curve = self.add(&format!("IFCPOLYLINE(({}))", points.join(",")));
            let tag = if a.tag.is_empty() { "$".to_string() } else { step_string(&a.tag) };
            let axis = self.add(&format!("IFCGRIDAXIS({tag},{curve},.T.)"));
            if along { &mut u } else { &mut v }.push(axis);
        }
        let placement = self.placement.clone();
        let grid_place = self.add(&format!("IFCLOCALPLACEMENT({storey_place},{placement})"));
        let g = self.guid_for(Some(&axes[0].id))?;
        let root = self.root(&g);
        let tail = if self.is2x3 { "$" } else { "$,$" };
        Ok(Some(self.add(&format!("IFCGRID({root},'Grid',$,$,{grid_place},$,({}),({}),{tail})", u.join(","), v.join(",")))))
    }

    /// gridElementOf (write.ts): a grid plug-in object as an IfcGrid of its straight plan lines (its UAxes across and its
    /// VAxes vertical), or as a polar grid of its rays and rings. None when the grid has a part that is neither a line, a
    /// whole circle nor text, or too few axes. A line or circle with a coordinate that is not finite is left out.
    pub fn grid_element_of(&mut self, id: &str, layer_id: &str, storey_place: &str) -> Result<Option<String>, String> {
        let object = self.object_of(id)?;
        self.grid_element_of_obj(object, id, layer_id, storey_place)
    }

    /// gridElementOf on the object the caller gives (writeIfcInner passes the layer's copy, as identifiedOn holds it).
    pub fn grid_element_of_obj(&mut self, object: &'a Value, id: &str, layer_id: &str, storey_place: &str) -> Result<Option<String>, String> {
        // its descendants on the layer (lines in a group are in the grid's group, which is its child)
        let mut children: HashMap<String, Vec<&'a Value>> = HashMap::default();
        for c in self.objects_on(layer_id) {
            let parent = text_at(c.get("parentId"))?;
            if !parent.is_empty() {
                children.entry(parent).or_default().push(c);
            }
        }
        let mut lines: Vec<((f64, f64), (f64, f64))> = Vec::new();
        let mut circles: Vec<((f64, f64), f64)> = Vec::new();
        let mut pending: Vec<String> = vec![id.to_string()];
        while let Some(current) = pending.pop() {
            let kids: Vec<&'a Value> = children.get(&current).cloned().unwrap_or_default();
            for c in kids {
                if c.get("kind").as_str() == Some("group") {
                    pending.push(text_at(c.get("id"))?);
                    continue;
                }
                let sh = c.get("shape");
                let kind = sh.get("kind").as_str();
                let points = arr(sh.get("points"));
                if kind == Some("line") && points.len() == 2 {
                    let (p, q) = (pt_of(&points[0]), pt_of(&points[1]));
                    if finite_pt(p) && finite_pt(q) {
                        lines.push((p, q));
                    }
                } else if kind == Some("arc") && truthy(sh.get("center")) && is_round_circle(sh) {
                    // a polar grid's rings are whole circles; a part of a circle, or an ellipse, is a grid the writer can't give axes
                    let center = pt_of(sh.get("center"));
                    let r = nullish_num(sh.get("rx"), 0.0);
                    if finite_pt(center) && r.is_finite() {
                        circles.push((center, r));
                    }
                } else if kind != Some("text") {
                    return Ok(None);
                }
            }
        }
        // the grid's axes are its lines on its spacing (xSpace and ySpace, from the origin); without a spacing, all are kept
        let records = self.records_of(id)?;
        let fields = parametric_fields(records);
        let spacing = |name: &str| first_positive(&fields, name);
        let on_pitch = |offset: f64, pitch: Option<f64>| -> bool {
            match pitch {
                None => true,
                Some(p) => (offset / p - js::round(offset / p)).abs() <= 1e-6,
            }
        };
        let x_pitch = spacing("xSpace");
        let y_pitch = spacing("ySpace");
        // the spacing runs from the grid's own insertion point, along its own turn: each line is measured in that frame
        let at = match object.get("insertion") {
            Value::Obj(_) => pt_of(object.get("insertion")),
            _ => (0.0, 0.0),
        };
        let turn = turn_of(object.get("turned"));
        let (cos, sin) = (js::cos(turn), js::sin(turn));
        let local = |pt: (f64, f64)| -> (f64, f64) {
            let dx = pt.0 - at.0;
            let dy = pt.1 - at.1;
            (dx * cos + dy * sin, -dx * sin + dy * cos)
        };
        // straight to within a nanometre per metre of the line
        let tolerance = |p: (f64, f64), q: (f64, f64)| -> f64 { js::max(1.0, js::hypot2(q.0 - p.0, q.1 - p.1)) * 1e-9 };
        let plugin = parametric_name(records).unwrap_or_default();
        let name = text_at(object.get("name"))?;
        let label = if !name.is_empty() {
            name
        } else if !plugin.is_empty() {
            plugin.clone()
        } else {
            "Grid".to_string()
        };

        if !circles.is_empty() {
            // A polar grid: its U axes are its lines out from its centre on its angle step (dTheta, degrees), its V axes its
            // circles round the centre on its ring step (deltaR). Every circle must be round the grid's insertion point.
            let ring_step = spacing("deltaR");
            let angle_step = spacing("dTheta");
            if !circles.iter().all(|c| {
                let l = local(c.0);
                js::hypot2(l.0, l.1) <= 1e-6 * js::max(1.0, c.1)
            }) {
                return Ok(None);
            }
            let mut rings: Vec<((f64, f64), f64)> = circles.iter().filter(|c| on_pitch(c.1, ring_step)).cloned().collect();
            rings.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(Ordering::Equal));
            let mut rays: Vec<(((f64, f64), (f64, f64)), f64)> = Vec::new();
            for l in &lines {
                let (p, q) = (local(l.0), local(l.1));
                // a ray runs from the centre: one end on it, the other away from it
                let (from, to) = if js::hypot2(p.0, p.1) <= js::hypot2(q.0, q.1) { (p, q) } else { (q, p) };
                let length = js::hypot2(to.0, to.1);
                if !(length > 0.0) || js::hypot2(from.0, from.1) > 1e-9 * js::max(1.0, length) {
                    continue;
                }
                let degrees = (((js::atan2(to.1, to.0) * 180.0) / PI) % 360.0 + 360.0) % 360.0;
                if on_pitch(degrees, angle_step) {
                    rays.push((*l, degrees));
                }
            }
            rays.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(Ordering::Equal));
            if rings.is_empty() || rays.is_empty() {
                return Ok(None);
            }
            let centre = circles[0].0;
            let mut u: Vec<String> = Vec::new();
            for (line, _) in &rays {
                let (p0, p1) = *line;
                let far = if js::hypot2(p0.0 - centre.0, p0.1 - centre.1) > js::hypot2(p1.0 - centre.0, p1.1 - centre.1) { p0 } else { p1 };
                u.push(self.axis_of(centre, far));
            }
            let mut v: Vec<String> = Vec::new();
            for (center, r) in &rings {
                let point = self.add(&format!("IFCCARTESIANPOINT(({},{}))", real(center.0), real(center.1)));
                let position = self.add(&format!("IFCAXIS2PLACEMENT2D({point},$)"));
                let circle = self.add(&format!("IFCCIRCLE({position},{})", real(*r)));
                v.push(self.add(&format!("IFCGRIDAXIS($,{circle},.F.)")));
            }
            return Ok(Some(self.grid_of(id, storey_place, &label, &plugin, &u, &v)?));
        }

        let across: Vec<((f64, f64), (f64, f64))> = lines
            .iter()
            .copied()
            .filter(|l| {
                let (p, q) = (local(l.0), local(l.1));
                (p.1 - q.1).abs() <= tolerance(p, q) && (p.0 - q.0).abs() > tolerance(p, q) && on_pitch(p.1, y_pitch)
            })
            .collect();
        let vertical: Vec<((f64, f64), (f64, f64))> = lines
            .iter()
            .copied()
            .filter(|l| {
                let (p, q) = (local(l.0), local(l.1));
                (p.0 - q.0).abs() <= tolerance(p, q) && (p.1 - q.1).abs() > tolerance(p, q) && on_pitch(p.0, x_pitch)
            })
            .collect();
        if across.len() < 2 || vertical.len() < 2 {
            return Ok(None);
        }
        let mut u: Vec<String> = Vec::new();
        for l in &across {
            u.push(self.axis_of(l.0, l.1));
        }
        let mut v: Vec<String> = Vec::new();
        for l in &vertical {
            v.push(self.axis_of(l.0, l.1));
        }
        Ok(Some(self.grid_of(id, storey_place, &label, &plugin, &u, &v)?))
    }

    /// dimsOf (write.ts): a door's or window's height and width (mm), from the first of `heights` and of `widths` its
    /// parameters have; None without both.
    pub fn dims_of(&self, id: &str, heights: &[&str], widths: &[&str]) -> Result<Option<(f64, f64)>, String> {
        let fields = self.params_of(id)?;
        Ok(match (pick_size(&fields, heights), pick_size(&fields, widths)) {
            (Some(h), Some(w)) => Some((h, w)),
            _ => None,
        })
    }

    /// sizeOf (write.ts): a door's or window's size as IFC's OverallHeight and OverallWidth, or None.
    pub fn size_of(&self, id: &str, heights: &[&str], widths: &[&str]) -> Result<Option<(String, String)>, String> {
        Ok(self.dims_of(id, heights, widths)?.map(|(h, w)| (real(h), real(w))))
    }

    /// vwDoor (write.ts): the object's identity class is a door.
    pub fn vw_door(&self, id: &str) -> Result<bool, String> {
        Ok(self.vw_class_of(id)?.map(|c| c.entity == "IFCDOOR").unwrap_or(false))
    }

    /// heightNames and widthNames (write.ts): the parameters a door's or window's size is read from, in order.
    pub fn height_names(&self, id: &str, entity: &str) -> Result<Vec<&'static str>, String> {
        Ok(height_names_of(self.vw_door(id)?, entity))
    }

    pub fn width_names(&self, id: &str, entity: &str) -> Result<Vec<&'static str>, String> {
        Ok(width_names_of(self.vw_door(id)?, entity))
    }

    /// cutOf (write.ts): the area a door or window set in a wall cuts out of it, mm² (its height times its width); None
    /// when it is not a door or window of a size.
    pub fn cut_of(&self, id: &str) -> Result<Option<f64>, String> {
        let plugin = parametric_name(self.records_of(id)?).unwrap_or_default();
        let kind = if plugin.is_empty() { None } else { plugin_class(&plugin) };
        let entity = match kind {
            Some(k) if k.entity == "IFCDOOR" || k.entity == "IFCWINDOW" => k.entity,
            _ => return Ok(None),
        };
        let heights = height_names_of(self.vw_door(id)?, entity);
        let widths = width_names_of(self.vw_door(id)?, entity);
        Ok(self.dims_of(id, &heights, &widths)?.map(|(h, w)| h * w))
    }

    /// cutsIn (write.ts): each wall's openings' cut-outs (mm²), for its net side area and volume: the doors and windows set
    /// in it that have a size, by wall in the order the walls were first met.
    pub fn cuts_in(&self) -> Result<Vec<(String, Vec<f64>)>, String> {
        let mut out: Vec<(String, Vec<f64>)> = Vec::new();
        for insert in &self.wall_order {
            let wall = match self.wall_of.get(insert) {
                Some(w) => w,
                None => continue,
            };
            if let Some(a) = self.cut_of(insert)? {
                match out.iter_mut().find(|(w, _)| w == wall) {
                    Some(entry) => entry.1.push(a),
                    None => out.push((wall.clone(), vec![a])),
                }
            }
        }
        Ok(out)
    }

}

fn opt_value(v: Option<String>) -> Value {
    match v {
        Some(s) => Value::Str(s),
        None => Value::Null,
    }
}

fn pair_value(a: &'static str, av: Value, b: &'static str, bv: Value) -> Value {
    Value::Obj(Obj::new().set(a, av).set(b, bv).0)
}

/// The Writer's space probes (ops 91 to 99), each on the cases or ids its input gives, in order, on one writer after the
/// frame and the pieces. The result is `{result, added}`: what the calls returned and the lines they added.
pub fn probe_space_ops<'a>(op: u32, input: &Value, w: &mut Writer<'a>) -> Result<Value, String> {
    let base = w.lines.len();
    let mut out: Vec<Value> = Vec::new();
    let cases = arr(input.get("cases"));
    let ids: Vec<String> = arr(input.get("ids")).iter().map(str_or_empty_value).collect();
    let text = |v: &Value| -> String { str_or_empty_value(v) };
    let names = |v: &Value| -> Vec<String> { arr(v).iter().map(str_or_empty_value).collect() };
    match op {
        91 => {
            for c in cases {
                let id = text(c.get("spaceId"));
                let sp: &'a SpaceIn = match w.spaces.get(id.as_str()) {
                    Some(s) => *s,
                    None => return Err(format!("IFC writer: space {id} was not gathered")),
                };
                let pieces = w.pieces_of(&sp.layer_id, &id);
                let line = w.space_element(sp, &pieces, &text(c.get("storeyPlace")), num(c.get("elevation")))?;
                out.push(Value::Str(line));
            }
        }
        92 => {
            for c in cases {
                let line = w.identified_space(&text(c.get("objectId")), &text(c.get("storeyPlace")))?;
                out.push(Value::Str(line));
            }
        }
        93 => {
            for c in cases {
                let line = w.kept_space_element(&text(c.get("objectId")), &text(c.get("shape")), &text(c.get("place")))?;
                out.push(Value::Str(line));
            }
        }
        94 => {
            for c in cases {
                let grid = w.grid_element_of(&text(c.get("objectId")), &text(c.get("layerId")), &text(c.get("storeyPlace")))?;
                out.push(opt_value(grid));
            }
        }
        95 => {
            for c in cases {
                out.push(match w.dims_of(&text(c.get("objectId")), &refs(&names(c.get("heights"))), &refs(&names(c.get("widths"))))? {
                    Some((h, wd)) => pair_value("height", Value::Num(h), "width", Value::Num(wd)),
                    None => Value::Null,
                });
            }
        }
        96 => {
            for c in cases {
                out.push(match w.size_of(&text(c.get("objectId")), &refs(&names(c.get("heights"))), &refs(&names(c.get("widths"))))? {
                    Some((h, wd)) => pair_value("height", Value::Str(h), "width", Value::Str(wd)),
                    None => Value::Null,
                });
            }
        }
        97 => {
            for c in cases {
                let id = text(c.get("objectId"));
                let entity = text(c.get("entity"));
                let heights = w.height_names(&id, &entity)?;
                let widths = w.width_names(&id, &entity)?;
                out.push(Value::Arr(vec![
                    Value::Arr(heights.iter().map(|s| Value::Str(s.to_string())).collect()),
                    Value::Arr(widths.iter().map(|s| Value::Str(s.to_string())).collect()),
                ]));
            }
        }
        98 => {
            for id in &ids {
                let door = w.vw_door(id)?;
                let cut = w.cut_of(id)?;
                out.push(Value::Arr(vec![
                    Value::Bool(door),
                    match cut {
                        Some(a) => Value::Num(a),
                        None => Value::Null,
                    },
                ]));
            }
        }
        99 => {
            for (wall, areas) in w.cuts_in()? {
                out.push(Value::Arr(vec![Value::Str(wall), Value::Arr(areas.into_iter().map(Value::Num).collect())]));
            }
        }
        _ => return Err(format!("no space operation {op}")),
    }
    let added: Vec<Value> = w.lines[base..].iter().map(|l| Value::Str(l.clone())).collect();
    Ok(Value::Obj(Obj::new().set("result", Value::Arr(out)).set("added", Value::Arr(added)).0))
}

fn str_or_empty_value(v: &Value) -> String {
    match v {
        Value::Str(s) => s.clone(),
        _ => String::new(),
    }
}

fn refs(v: &[String]) -> Vec<&str> {
    v.iter().map(|s| s.as_str()).collect()
}
