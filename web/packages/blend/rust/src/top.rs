//! The file's whole read (read.ts's Reader.read and uvSums): the objects in order, their parts grouped by collection when a
//! file has more than one, and the textures, lights, saved views and hidden class around them. Step for step.

use crate::object::MeshData;
use crate::read::{Reader, R};
use crate::scene::{Item, Part};
use rodeo_format::tree::tree_top;
use rodeo_format::{Obj, Value};

const OB_MESH: f64 = 1.0;
const HIDDEN_TAG: &str = "Hidden in Blender";

/// A count as `toLocaleString("en")` writes it: digits in threes, separated by commas.
pub fn en_count(n: u64) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    out
}

impl<'a> Reader<'a> {
    /// The parts of the scene's mesh objects, and what was left out of it, as read.ts's read() returns them.
    pub fn read(&mut self) -> R<Value> {
        let mut items: Vec<Item> = Vec::new();
        for (ob, holder) in self.objects()? {
            self.object(ob, &holder, &mut items)?;
        }
        // objects in two or more collections are grouped by the collection that holds them
        let holder_count = {
            let mut names: Vec<&str> = items.iter().map(|it| it.holder.as_str()).collect();
            names.sort();
            names.dedup();
            names.len()
        };
        let mut parts: Vec<Part> = Vec::new();
        for it in &items {
            for p in &it.parts {
                let mut p = p.clone();
                if holder_count > 1 && !it.holder.is_empty() {
                    p.group = Some(it.holder.clone());
                }
                parts.push(p);
            }
        }
        let mm = self.mm_per_unit()?;
        let frame = Obj::new().set("mm", mm).set("yUp", false);
        // the textures, lights, saved views and hidden class come after the parts, in this order
        let mut extra = Obj::new();
        if !self.textures.is_empty() {
            extra.put("textures", Value::Arr(self.textures.iter().cloned().map(Value::from).collect()));
        }
        if !self.lights.is_empty() {
            extra.put("lights", Value::Arr(self.lights.iter().cloned().map(Value::from).collect()));
        }
        let views = self.saved_views()?;
        if !views.is_empty() {
            let named = Value::Arr(views.into_iter().map(Value::from).collect());
            extra.put("views", Obj::new().set("named", named).set("model", Value::Arr(Vec::new())));
        }
        if self.hidden_count != 0 {
            let tag = Obj::new().set("name", HIDDEN_TAG).set("color", Obj::new().set("r", 0.0).set("g", 0.0).set("b", 0.0));
            let verb = if self.hidden_count == 1 { "object comes" } else { "objects come" };
            let warning = format!("{} hidden {verb} in on the class \"{HIDDEN_TAG}\"", en_count(self.hidden_count));
            extra.put("tags", Value::Arr(vec![Value::from(tag)]));
            extra.put("warnings", Value::Arr(vec![Value::Str(warning)]));
        }
        let skipped = Obj(self.skipped.iter().map(|(k, n)| (rodeo_format::Key::Owned(k.clone()), Value::Num(*n))).collect());
        let part_values: Vec<Value> = parts.iter().map(|p| p.to_value()).collect();
        if !self.lines.is_empty() {
            let mut top = match tree_top(part_values, Vec::new(), Vec::new()) {
                Value::Obj(v) => Obj(v),
                _ => Obj::new(),
            };
            top.put("lines", Value::Arr(self.lines.iter().cloned().map(Value::from).collect()));
            let tree = Obj::new().set("symbols", Value::Arr(Vec::new())).set("top", top);
            let mut out = Obj::new()
                .set("parts", Value::Arr(Vec::new()))
                .set("skipped", skipped)
                .set("frame", frame)
                .set("tree", tree);
            for (k, v) in extra.0 {
                out.0.push((k, v));
            }
            return Ok(out.into());
        }
        let mut out = Obj::new().set("parts", Value::Arr(part_values)).set("skipped", skipped).set("frame", frame);
        for (k, v) in extra.0 {
            out.0.push((k, v));
        }
        Ok(out.into())
    }

    /// Each mesh object's first UV map summed: its corner count and the sums of u and v (read.ts's uvSums).
    pub fn uv_sums(&mut self) -> R<Value> {
        let mut out = Obj::new();
        for (ob, _holder) in self.objects()? {
            if self.num(ob, &["type"])? != OB_MESH {
                continue;
            }
            let addr = self.ptr(ob, &["data"])?;
            let me = match self.ref_of(addr, "Mesh")? {
                Some(me) => me,
                None => continue,
            };
            let m: MeshData = self.mesh_data(me)?;
            let nl = m.corners.len();
            let uv = match self.uvs(me, nl)? {
                Some(uv) => uv,
                None => continue,
            };
            let mut su = 0.0;
            let mut sv = 0.0;
            for c in 0..nl {
                su += uv[2 * c];
                sv += uv[2 * c + 1];
            }
            let name = self.name_of(ob)?;
            out.put(rodeo_format::Key::Owned(name), Value::Nums(vec![nl as f64, su, sv]));
        }
        Ok(out.into())
    }
}
