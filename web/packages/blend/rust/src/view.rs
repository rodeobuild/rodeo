//! Visibility, cameras, force fields and custom properties (read.ts's hiddenIn, visibleBases, activeCamera, forceField,
//! camera, viewOf, frameAspect, savedViews, setsOf, propsOf, propValue and arrayText), step for step.

use crate::jsx::to_precision_number;
use crate::read::{Reader, Ref, R};
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use std::collections::HashSet;

const OB_RESTRICT_VIEWPORT: i32 = 1;
const BASE_VISIBLE: i32 = 0x10;
const CAM_PERSP: f64 = 0.0;
const CAM_ORTHO: f64 = 1.0;
const SENSOR_FIT_AUTO: f64 = 0.0;
const SENSOR_FIT_HORIZONTAL: f64 = 1.0;
const SENSOR_FIT_VERTICAL: f64 = 2.0;
const IDP_STRING: f64 = 0.0;
const IDP_INT: f64 = 1.0;
const IDP_FLOAT: f64 = 2.0;
const IDP_ARRAY: f64 = 5.0;
const IDP_GROUP: f64 = 6.0;
const IDP_DOUBLE: f64 = 8.0;
const IDP_BOOLEAN: f64 = 10.0;
const MAX_DEPTH: usize = 64;

/// The file's version before 2.90, where a base's flag bits are not the ones Blender reads.
const VERSION_2_90: f64 = 290.0;

/// A property's kind and value, as Object Info shows them (read.ts's Property without its name).
pub struct PropValue {
    pub kind: &'static str,
    pub value: Value,
}

/// `String(v)` of a property value (text, a number or a boolean), for the text of a group.
fn js_string(v: &Value) -> String {
    match v {
        Value::Str(s) => s.clone(),
        Value::Num(n) => js::num_to_string(*n),
        Value::Bool(b) => if *b { "true".to_string() } else { "false".to_string() },
        _ => String::new(),
    }
}

impl<'a> Reader<'a> {
    /// Whether an object is hidden in Blender: its own viewport hide flag, or no base in the first view layer.
    /// A file with no view layer (before 2.80) has no bases to check, so only the flag counts.
    pub fn hidden_in(&mut self, ob: Ref) -> R<bool> {
        if self.has(ob, &["restrictflag"]) && js::to_int32(self.num(ob, &["restrictflag"])?) & OB_RESTRICT_VIEWPORT != 0 {
            return Ok(true);
        }
        // before 2.90 the base flags are stored with other bits, so only the object's own flag counts
        if self.version < VERSION_2_90 {
            return Ok(false);
        }
        match self.visible_bases()? {
            Some(bases) => Ok(!bases.contains(&ob.at)),
            None => Ok(false),
        }
    }

    /// The objects with a visible base in the first view layer (by their struct position), or None where the file has no
    /// view layer.
    pub fn visible_bases(&mut self) -> R<Option<HashSet<usize>>> {
        if let Some(known) = &self.view_bases {
            return Ok(known.clone());
        }
        let scene = self.scene_ref()?;
        let layers = match scene {
            Some(s) if self.has(s, &["view_layers"]) => self.list(s, &["view_layers"], "ViewLayer")?,
            _ => Vec::new(),
        };
        if layers.is_empty() {
            self.view_bases = Some(None);
            return Ok(None);
        }
        let mut out: HashSet<usize> = HashSet::new();
        for base in self.list(layers[0], &["object_bases"], "Base")? {
            if js::to_int32(self.num(base, &["flag"])?) & BASE_VISIBLE == 0 {
                continue;
            }
            let addr = self.ptr(base, &["object"])?;
            if let Some(ob) = self.ref_of(addr, "Object")? {
                out.insert(ob.at);
            }
        }
        self.view_bases = Some(Some(out.clone()));
        Ok(Some(out))
    }

    /// The struct position of the scene's camera object, or -1 when it has none.
    pub fn active_camera(&self) -> R<i64> {
        let scene = self.scene_ref()?;
        let ob = match scene {
            Some(s) if self.has(s, &["camera"]) => {
                let addr = self.opt_ptr(s, &["camera"])?;
                self.ref_of(addr, "Object")?
            }
            _ => None,
        };
        Ok(match ob {
            Some(o) => o.at as i64,
            None => -1,
        })
    }

    /// An empty with a physics field (its forcefield kind is not "none") is a force field: counted, not drawn.
    pub fn force_field(&mut self, ob: Ref) -> R<bool> {
        let pd = if self.has(ob, &["pd"]) {
            let addr = self.ptr(ob, &["pd"])?;
            self.ref_of(addr, "PartDeflect")?
        } else {
            None
        };
        match pd {
            Some(p) => Ok(self.num(p, &["forcefield"])? != 0.0),
            None => Ok(false),
        }
    }

    /// A camera object: a saved view, unless it is panoramic (counted).
    pub fn camera(&mut self, ob: Ref) -> R<()> {
        let addr = self.ptr(ob, &["data"])?;
        let cam = match self.ref_of(addr, "Camera")? {
            Some(c) => c,
            None => return Ok(()),
        };
        let name = self.name_of(ob)?;
        match self.view_of(ob, cam, &name)? {
            Some(view) => self.cameras.push((view, ob.at as u64)),
            None => self.leave("panoramic camera"),
        }
        Ok(())
    }

    /// A camera as a saved view, in millimetres and z up: its place and direction from its world matrix (it looks down its
    /// own -Z), and its frame from its lens and sensor (or its ortho scale). None for a panoramic camera.
    pub fn view_of(&mut self, ob: Ref, cam: Ref, name: &str) -> R<Option<Obj>> {
        let kind = self.num(cam, &["type"])?;
        if kind != CAM_PERSP && kind != CAM_ORTHO {
            return Ok(None);
        }
        let m = self.world(ob, 0)?;
        let mm = self.mm_per_unit()?;
        let column = |c: usize| -> [f64; 3] { [m[c], m[4 + c], m[8 + c]] };
        let unit = |v: [f64; 3]| -> [f64; 3] {
            let l = js::hypot3(v[0], v[1], v[2]);
            let len = if l == 0.0 || l.is_nan() { 1.0 } else { l };
            [v[0] / len, v[1] / len, v[2] / len]
        };
        let right = unit(column(0));
        let up = unit(column(1));
        let back = unit(column(2));
        let location = [m[3] * mm, m[7] * mm, m[11] * mm];
        let aspect = self.frame_aspect()?;
        let fit = if self.has(cam, &["sensor_fit"]) { self.num(cam, &["sensor_fit"])? } else { SENSOR_FIT_AUTO };
        let horizontal = fit == SENSOR_FIT_HORIZONTAL || (fit != SENSOR_FIT_VERTICAL && aspect >= 1.0);
        let shift_x = if self.has(cam, &["shiftx"]) { self.num(cam, &["shiftx"])? } else { 0.0 };
        let shift_y = if self.has(cam, &["shifty"]) { self.num(cam, &["shifty"])? } else { 0.0 };
        let near = (if self.has(cam, &["clipsta"]) { self.num(cam, &["clipsta"])? } else { 0.1 }) * mm;
        // half the frame across and up on its fit axis, and the frame's centre, in the camera's units at distance one
        let axis = if kind == CAM_PERSP {
            let lens = self.num(cam, &["lens"])?;
            // a file before 2.5x has no sensor fields: its camera takes Blender's default sensor, 36 mm wide and 24 mm high
            let sensor = if fit == SENSOR_FIT_VERTICAL {
                if self.has(cam, &["sensor_y"]) {
                    self.num(cam, &["sensor_y"])?
                } else {
                    24.0
                }
            } else if self.has(cam, &["sensor_x"]) {
                self.num(cam, &["sensor_x"])?
            } else {
                36.0
            };
            if lens > 0.0 {
                sensor / lens
            } else {
                1.0
            }
        } else {
            self.num(cam, &["ortho_scale"])?
        };
        let half = axis / 2.0;
        let half_w = if horizontal { half } else { half * aspect };
        let half_h = if horizontal { half / aspect } else { half };
        let cx = shift_x * axis;
        let cy = shift_y * axis;
        // a perspective frame grows with its distance, so its edges are taken at the near plane; an ortho frame is its extent
        let scale = if kind == CAM_PERSP { near } else { mm };
        let frustum = Obj::new()
            .set("left", (cx - half_w) * scale)
            .set("right", (cx + half_w) * scale)
            .set("bottom", (cy - half_h) * scale)
            .set("top", (cy + half_h) * scale)
            .set("near", near);
        let direction = [-back[0], -back[1], -back[2]];
        Ok(Some(
            Obj::new()
                .set("name", name)
                .set("projection", if kind == CAM_PERSP { "perspective" } else { "parallel" })
                .set("location", Value::Nums(location.to_vec()))
                .set("direction", Value::Nums(direction.to_vec()))
                .set("up", Value::Nums(up.to_vec()))
                .set("right", Value::Nums(right.to_vec()))
                .set("frustum", frustum)
                .set("target", Value::Null),
        ))
    }

    /// The render's pixel aspect (its width over its height, pixel aspect taken in); 1 where the file has no render settings.
    pub fn frame_aspect(&self) -> R<f64> {
        let scene = self.scene_ref()?;
        let rd = match scene {
            Some(s) if self.has(s, &["r"]) => Some(self.sub(s, &["r"])?),
            _ => None,
        };
        let rd = match rd {
            Some(r) if self.has(r, &["xsch"]) && self.has(r, &["xasp"]) => r,
            _ => return Ok(1.0),
        };
        let w = self.num(rd, &["xsch"])? * self.num(rd, &["xasp"])?;
        let h = self.num(rd, &["ysch"])? * self.num(rd, &["yasp"])?;
        Ok(if w > 0.0 && h > 0.0 { w / h } else { 1.0 })
    }

    /// The cameras as saved views: the scene's active one first, then the rest in the file's order, each name made unique.
    pub fn saved_views(&self) -> R<Vec<Obj>> {
        let active = self.active_camera()?;
        let mut sorted: Vec<&(Obj, u64)> = self.cameras.iter().collect();
        // a stable sort: the active camera first, the rest in order
        sorted.sort_by_key(|c| std::cmp::Reverse(c.1 as i64 == active));
        let mut out: Vec<Obj> = Vec::new();
        for c in sorted {
            let base = match c.0.get("name") {
                Some(Value::Str(s)) => s.clone(),
                _ => String::new(),
            };
            let mut name = base.clone();
            let mut n = 2;
            while out.iter().any(|v| matches!(v.get("name"), Some(Value::Str(s)) if *s == name)) {
                name = format!("{base} {n}");
                n += 1;
            }
            let mut view = c.0.clone();
            view.put("name", name.as_str());
            out.push(view);
        }
        Ok(out)
    }

    /// An object's custom properties, and its mesh data's (named "Mesh: ..."), as the Object Info set "Custom properties".
    /// The file's internal properties (names starting "_" or "cycles") are left out.
    pub fn sets_of(&mut self, ob: Ref, me: Ref) -> R<Option<Obj>> {
        let mut props = self.props_of(ob, "")?;
        props.extend(self.props_of(me, "Mesh: ")?);
        if props.is_empty() {
            return Ok(None);
        }
        let psets = Obj::new().set("Custom properties", Value::Arr(props.into_iter().map(Value::from).collect()));
        let ifc = Obj::new().set("psets", psets);
        Ok(Some(Obj::new().set("ifc", ifc)))
    }

    /// The custom properties of an ID: the children of its root group, each as a property.
    pub fn props_of(&mut self, owner: Ref, prefix: &str) -> R<Vec<Obj>> {
        // a file's struct table may leave an ID out (a hand-built one does), and then it has no properties
        if !self.has(owner, &["id"]) {
            return Ok(Vec::new());
        }
        let id = self.sub(owner, &["id"])?;
        let root = self.opt_ptr(id, &["properties"])?;
        let group = if root != 0 { self.ref_of(root, "IDProperty")? } else { None };
        let group = match group {
            Some(g) => g,
            None => return Ok(Vec::new()),
        };
        let data = self.sub(group, &["data"])?;
        let mut out: Vec<Obj> = Vec::new();
        for p in self.list(data, &["group"], "IDProperty")? {
            let name = self.str_field(p, &["name"])?;
            if name.is_empty() || name.starts_with('_') || name.starts_with("cycles") {
                continue;
            }
            match self.prop_value(p, 0)? {
                Some(v) => out.push(Obj::new().set("name", format!("{prefix}{name}").as_str()).set("kind", v.kind).set("value", v.value)),
                None => self.leave("custom property of another kind"),
            }
        }
        Ok(out)
    }

    /// A custom property's value as Object Info shows it: strings, numbers and booleans as they are, arrays and groups as text.
    pub fn prop_value(&mut self, p: Ref, depth: usize) -> R<Option<PropValue>> {
        let kind = self.num(p, &["type"])?;
        let data = self.sub(p, &["data"])?;
        // the scalar's place inside the data (its DNA field `val`), which a number, a boolean or a float is read from
        let at = data.at + self.field(data, &["val"])?.offset;
        if kind == IDP_STRING {
            let addr = self.ptr(data, &["pointer"])?;
            let text = self.text(addr)?;
            return Ok(Some(PropValue { kind: "text", value: Value::Str(text) }));
        }
        if kind == IDP_INT {
            return Ok(Some(PropValue { kind: "integer", value: Value::Num(self.num(data, &["val"])?) }));
        }
        if kind == IDP_FLOAT {
            return Ok(Some(PropValue { kind: "number", value: Value::Num(self.f32_at(at)?) }));
        }
        if kind == IDP_DOUBLE {
            return Ok(Some(PropValue { kind: "number", value: Value::Num(self.f64_at(at)?) }));
        }
        if kind == IDP_BOOLEAN {
            return Ok(Some(PropValue { kind: "boolean", value: Value::Bool(self.num(data, &["val"])? != 0.0) }));
        }
        if kind == IDP_ARRAY {
            return Ok(self.array_text(p, data)?.map(|text| PropValue { kind: "text", value: Value::Str(text) }));
        }
        if kind == IDP_GROUP {
            if depth > MAX_DEPTH {
                return Ok(Some(PropValue { kind: "text", value: Value::Str("...".to_string()) }));
            }
            let children_data = self.sub(p, &["data"])?;
            let children = self.list(children_data, &["group"], "IDProperty")?;
            let mut items: Vec<String> = Vec::new();
            for c in children {
                let v = self.prop_value(c, depth + 1)?;
                let name = self.str_field(c, &["name"])?;
                let shown = match v {
                    Some(v) => js_string(&v.value),
                    None => "?".to_string(),
                };
                items.push(format!("{name}: {shown}"));
            }
            return Ok(Some(PropValue { kind: "text", value: Value::Str(format!("{{{}}}", items.join(", "))) }));
        }
        Ok(None)
    }

    /// An array property's values, comma-separated (ints, floats or doubles), or None when its data is not read.
    pub fn array_text(&mut self, p: Ref, data: Ref) -> R<Option<String>> {
        let subtype = self.num(p, &["subtype"])?;
        let n = self.num(p, &["len"])?;
        let size: usize = if subtype == IDP_INT || subtype == IDP_FLOAT {
            4
        } else if subtype == IDP_DOUBLE {
            8
        } else {
            0
        };
        let addr = self.ptr(data, &["pointer"])?;
        let arr = self.raw(addr);
        let arr = match arr {
            Some(a) if size != 0 && !((a.len as f64) < n * size as f64) => a,
            _ => return Ok(None),
        };
        let mut vals: Vec<String> = Vec::new();
        let mut i = 0usize;
        while (i as f64) < n {
            let at = arr.at + size * i;
            let v = if subtype == IDP_INT {
                self.i32_at(at)? as f64
            } else if size == 4 {
                self.f32_at(at)?
            } else {
                self.f64_at(at)?
            };
            vals.push(js::num_to_string(to_precision_number(v, 7)));
            i += 1;
        }
        Ok(Some(vals.join(", ")))
    }
}
