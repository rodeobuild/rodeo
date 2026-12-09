//! ../src/read.ts in Rust: readTekla, the 8.95 model database read into 3D members. Step for step as read.ts does it,
//! with JavaScript's own number and text rules (rodeo_format::js) and the same messages and skipped counts.

use crate::container::{inflated, read_container, Container, Table};
use crate::profile::{contour_outline, ear_clip, plate_thickness, section, Pt, Section};
use crate::schema::{fields, Field, Ty, TABLES};
use rodeo_format::js::{self, dataview_u32, dataview_u64, latin1, num_to_string, parse_int};
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

type V3 = [f64; 3];

fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// norm: `a / (Math.hypot(a) || 1)`
fn norm(a: V3) -> V3 {
    let mut l = js::hypot3(a[0], a[1], a[2]);
    if l == 0.0 || l.is_nan() {
        l = 1.0;
    }
    [a[0] / l, a[1] / l, a[2] / l]
}

/// A field's value: a number (u32, f32, f64) or the text read from the record's bytes.
enum Val {
    Num(f64),
    Text(String),
}

fn num_of(v: Val) -> f64 {
    match v {
        Val::Num(n) => n,
        // a text field read as a number never happens in the 8.95 layout the reader uses
        Val::Text(_) => f64::NAN,
    }
}

fn text_of(v: Val) -> String {
    match v {
        Val::Text(s) => s,
        Val::Num(n) => num_to_string(n),
    }
}

/// readValue: a record's field as its type says, a text field up to its first zero byte, trimmed.
fn read_value(rec: &[u8], f: &Field) -> Result<Val, String> {
    let at = f.offset as usize;
    Ok(match f.ty {
        Ty::U32 => Val::Num(dataview_u32(rec, at as f64)? as f64),
        Ty::F32 => Val::Num(f32::from_bits(dataview_u32(rec, at as f64)?) as f64),
        Ty::F64 => Val::Num(f64::from_bits(dataview_u64(rec, at as f64)?)),
        Ty::Text => {
            let mut bytes: Vec<u8> = Vec::new();
            let mut i = 0usize;
            while i < f.size as usize && at + i < rec.len() {
                let b = rec[at + i];
                if b == 0 {
                    break;
                }
                bytes.push(b);
                i += 1;
            }
            Val::Text(js::trim(&latin1(&bytes)).to_string())
        }
    })
}

fn schema_index(name: &str) -> Option<usize> {
    TABLES.iter().position(|row| row.0 == name)
}

/// tableFor: the file's table for a schema table name (None when the file lacks it), checking tuple size and descriptors.
fn table_for<'a, 'c>(c: &'c Container<'a>, name: &str) -> Result<Option<(&'c Table<'a>, &'static [Field])>, String> {
    let Some(i) = schema_index(name) else {
        return Ok(None);
    };
    let Some(table) = c.tables.get(i) else {
        return Ok(None);
    };
    let (_, tuple, desc) = TABLES[i];
    let file_desc: String = table.desc.iter().map(|&d| if d != 0 { "1" } else { "0" }).collect();
    if table.tuple != tuple as u64 || file_desc != desc {
        return Err(format!("the Tekla table {name} does not match its 8.95 layout"));
    }
    let Some(list) = fields(name) else {
        return Err(format!("no 8.95 field list for {name}"));
    };
    Ok(Some((table, list)))
}

fn field_of(list: &'static [Field], name: &str) -> Result<&'static Field, String> {
    list.iter().find(|f| f.name == name).ok_or_else(|| format!("the 8.95 field {name} is missing"))
}

fn find_field(list: &'static [Field], name: &str) -> Option<&'static Field> {
    list.iter().find(|f| f.name == name)
}

struct Seg {
    next: u32,
    text: String,
}

/// The string table as id -> (next id, text), so a profile written in several pieces can be joined.
fn string_segments(c: &Container) -> Result<HashMap<u32, Seg>, String> {
    let mut out = HashMap::new();
    let Some((t, list)) = table_for(c, "string")? else {
        return Ok(out);
    };
    let id = field_of(list, "id")?;
    let next = field_of(list, "next_id")?;
    let text = field_of(list, "string")?;
    for rec in &t.records {
        let k = num_of(read_value(rec, id)?) as u32;
        let next = num_of(read_value(rec, next)?) as u32;
        let text = text_of(read_value(rec, text)?);
        out.insert(k, Seg { next, text });
    }
    Ok(out)
}

fn joined_string(segments: &HashMap<u32, Seg>, id: u32) -> String {
    let mut out = String::new();
    let mut at = id;
    let mut n = 0usize;
    while at != 0 && n <= segments.len() {
        let Some(seg) = segments.get(&at) else {
            break;
        };
        out.push_str(&seg.text);
        at = seg.next;
        n += 1;
    }
    out
}

struct PartAttr {
    profile: String,
    material: String,
    cls: f64,
    name: String,
}

const ATTR_TABLES: [&str; 9] = [
    "old_part_attr_911", "old_part_attr_866", "old_part_attr_801", "old_part_attr_787",
    "old_part_attr_784", "old_part_attr_742", "old_part_attr_650", "old_part_attr_644", "old_part_attr_622",
];

/// Attribute rows by id: the first populated attribute table wins a shared id, as the SDK's first-found table does.
fn part_attributes(c: &Container, strings: &HashMap<u32, Seg>) -> Result<HashMap<u32, PartAttr>, String> {
    let mut out: HashMap<u32, PartAttr> = HashMap::new();
    for name in ATTR_TABLES {
        let Some((t, list)) = table_for(c, name)? else {
            continue;
        };
        let id = field_of(list, "id")?;
        let prof = find_field(list, "Geometry").or_else(|| find_field(list, "prof"));
        let param = find_field(list, "ParameterStringId");
        let mat = field_of(list, "mat")?;
        let cls = field_of(list, "ryhma")?;
        let ben = field_of(list, "ben")?;
        let Some(prof) = prof else {
            continue;
        };
        for rec in &t.records {
            let key = num_of(read_value(rec, id)?) as u32;
            if out.contains_key(&key) {
                continue;
            }
            let mut profile = text_of(read_value(rec, prof)?);
            if let Some(param) = param {
                let pid = num_of(read_value(rec, param)?) as u32;
                if pid != 0 {
                    profile.push_str(&joined_string(strings, pid));
                }
            }
            let profile = js::trim(&profile).to_string();
            let material = text_of(read_value(rec, mat)?);
            let cls_v = parse_int(&text_of(read_value(rec, cls)?), 10);
            let cls_v = if cls_v == 0.0 || cls_v.is_nan() { 0.0 } else { cls_v };
            let name_v = text_of(read_value(rec, ben)?);
            out.insert(key, PartAttr { profile, material, cls: cls_v, name: name_v });
        }
    }
    Ok(out)
}

/// The triangles that sweep a section from the member's start along its length: sides, and the caps (or the rings of a hollow).
pub fn sweep_section(origin: V3, xdir: V3, ydir: V3, length: f64, s: &Section) -> Vec<[f64; 9]> {
    let x = norm(xdir);
    let y = norm(ydir);
    let z = norm(cross(x, norm(ydir)));
    let at = |p: Pt, along: f64| -> V3 {
        [
            origin[0] + x[0] * along + y[0] * p.0 + z[0] * p.1,
            origin[1] + x[1] * along + y[1] * p.0 + z[1] * p.1,
            origin[2] + x[2] * along + y[2] * p.0 + z[2] * p.1,
        ]
    };
    let mut faces: Vec<[f64; 9]> = Vec::new();
    let tri = |faces: &mut Vec<[f64; 9]>, a: V3, b: V3, c: V3| {
        faces.push([a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]);
    };
    let quad = |faces: &mut Vec<[f64; 9]>, a: V3, b: V3, c: V3, d: V3| {
        tri(faces, a, b, c);
        tri(faces, a, c, d);
    };
    let lp = &s.outer;
    let n = lp.len();
    for i in 0..n {
        let p0 = lp[i];
        let p1 = lp[(i + 1) % n];
        quad(&mut faces, at(p0, 0.0), at(p1, 0.0), at(p1, length), at(p0, length));
    }
    if let Some(inner) = &s.inner {
        for i in 0..n {
            let p0 = inner[i];
            let p1 = inner[(i + 1) % n];
            quad(&mut faces, at(p0, 0.0), at(p1, 0.0), at(p1, length), at(p0, length));
        }
        for i in 0..n {
            let j = (i + 1) % n;
            quad(&mut faces, at(lp[i], 0.0), at(lp[j], 0.0), at(inner[j], 0.0), at(inner[i], 0.0));
            quad(&mut faces, at(lp[i], length), at(inner[i], length), at(inner[j], length), at(lp[j], length));
        }
    } else {
        for [a, b, c] in ear_clip(lp) {
            tri(&mut faces, at(lp[a], 0.0), at(lp[c], 0.0), at(lp[b], 0.0));
            tri(&mut faces, at(lp[a], length), at(lp[b], length), at(lp[c], length));
        }
    }
    faces
}

/// A contour plate: its outline in the plate's own axes, extruded along the normal by its thickness.
fn plate_faces(origin: V3, xdir: V3, ydir: V3, outline: &[Pt], t: f64) -> Vec<[f64; 9]> {
    let x = norm(xdir);
    let y = norm(ydir);
    let z = norm(cross(x, y));
    let at = |p: Pt, h: f64| -> V3 {
        [
            origin[0] + x[0] * p.0 + y[0] * p.1 + z[0] * h,
            origin[1] + x[1] * p.0 + y[1] * p.1 + z[1] * h,
            origin[2] + x[2] * p.0 + y[2] * p.1 + z[2] * h,
        ]
    };
    let mut faces: Vec<[f64; 9]> = Vec::new();
    let tri = |faces: &mut Vec<[f64; 9]>, a: V3, b: V3, c: V3| {
        faces.push([a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]);
    };
    let n = outline.len();
    for [a, b, c] in ear_clip(outline) {
        tri(&mut faces, at(outline[a], 0.0), at(outline[c], 0.0), at(outline[b], 0.0));
        tri(&mut faces, at(outline[a], t), at(outline[b], t), at(outline[c], t));
    }
    for i in 0..n {
        let j = (i + 1) % n;
        tri(&mut faces, at(outline[i], 0.0), at(outline[j], 0.0), at(outline[j], t));
        tri(&mut faces, at(outline[i], 0.0), at(outline[j], t), at(outline[i], t));
    }
    faces
}

/// The file's refusal for another internal format (the release named when Rodeo knows it).
fn refusal(format: &str) -> String {
    let release = match format {
        "7.82" => " (Tekla Structures 19)",
        "8.95" => " (Tekla Structures 2020)",
        _ => "",
    };
    format!(
        "This Tekla model is internal format {format}{release}. Rodeo reads Tekla Structures 2020 models (format 8.95) so far. Export IFC from Tekla Structures, then import that."
    )
}

/// The skipped counts, in the order their keys were first counted (a plain object's key order).
#[derive(Default)]
struct Skipped(Vec<(String, f64)>);

impl Skipped {
    fn count(&mut self, key: &str, n: f64) {
        match self.0.iter_mut().find(|(k, _)| k == key) {
            Some(slot) => slot.1 += n,
            None => self.0.push((key.to_string(), n)),
        }
    }
}

/// readTekla(bytes, name): the model's parts, skipped counts and frame, as the TypeScript's MeshFile.
pub fn read_tekla(bytes: &[u8], _name: &str) -> Result<Value, String> {
    let owned = inflated(bytes)?;
    let raw: &[u8] = owned.as_deref().unwrap_or(bytes);
    let c = read_container(raw)?;
    if c.format != "8.95" {
        return Err(refusal(&c.format));
    }
    let mut skipped = Skipped::default();

    // what the file holds that is not a member, counted
    for (table, key) in [("bolt", "bolt"), ("welding", "weld"), ("rebar", "reinforcement")] {
        if let Some(i) = schema_index(table) {
            if let Some(t) = c.tables.get(i) {
                if t.visible != 0 {
                    skipped.count(key, t.visible as f64);
                }
            }
        }
    }

    let strings = string_segments(&c)?;
    let attrs = part_attributes(&c, &strings)?;
    let mut csys: HashMap<u32, (V3, V3)> = HashMap::new();
    if let Some((axes, list)) = table_for(&c, "coordsys_attr")? {
        let id = field_of(list, "id")?;
        let names = ["xdir_x", "xdir_y", "xdir_z", "ydir_x", "ydir_y", "ydir_z"];
        let mut f: Vec<&'static Field> = Vec::new();
        for n in names {
            f.push(field_of(list, n)?);
        }
        for rec in &axes.records {
            let mut v = [0.0f64; 6];
            for (k, x) in f.iter().enumerate() {
                v[k] = num_of(read_value(rec, x)?);
            }
            let key = num_of(read_value(rec, id)?) as u32;
            csys.insert(key, ([v[0], v[1], v[2]], [v[3], v[4], v[5]]));
        }
    }

    // contour plate outlines: part -> geometry_tree_node (Type 1 = contour) -> old_partpolygon_898 (x1..x10, y1..y10)
    let mut nodes: HashMap<u32, (u32, f64)> = HashMap::new();
    if let Some((tree, list)) = table_for(&c, "geometry_tree_node")? {
        let fid = field_of(list, "Id")?;
        let ftype = field_of(list, "Type")?;
        let fgeo = field_of(list, "GeometryId")?;
        for rec in &tree.records {
            let k = num_of(read_value(rec, fid)?) as u32;
            let geometry = num_of(read_value(rec, fgeo)?) as u32;
            let ty = num_of(read_value(rec, ftype)?);
            nodes.insert(k, (geometry, ty));
        }
    }
    let mut polys: HashMap<u32, Vec<Pt>> = HashMap::new();
    if let Some((poly, list)) = table_for(&c, "old_partpolygon_898")? {
        let fid = field_of(list, "id")?;
        for rec in &poly.records {
            let mut pts: Vec<Pt> = Vec::new();
            for i in 1..=10 {
                let x = num_of(read_value(rec, field_of(list, &format!("x{i}"))?)?);
                let y = num_of(read_value(rec, field_of(list, &format!("y{i}"))?)?);
                let ty = num_of(read_value(rec, field_of(list, &format!("types{i}"))?)?);
                if x.is_finite() && y.is_finite() {
                    pts.push((x, y));
                }
                if ty == 2147483647.0 {
                    break;
                }
            }
            let k = num_of(read_value(rec, fid)?) as u32;
            polys.insert(k, pts);
        }
    }

    let mut parts: Vec<Value> = Vec::new();
    let Some((members, list)) = table_for(&c, "part")? else {
        return Err("the Tekla model has no part table".into());
    };
    let f_attr = field_of(list, "part_attr_id")?;
    let f_csys = field_of(list, "csys_attr_id")?;
    let fx = field_of(list, "csys_x")?;
    let fy = field_of(list, "csys_y")?;
    let fz = field_of(list, "csys_z")?;
    let fl = field_of(list, "csys_length")?;
    let f_geo = field_of(list, "GeometryTreeRootId")?;
    // the start and end offsets (positioning table), by PositioningAttrId
    let mut offsets: HashMap<u32, [f64; 6]> = HashMap::new();
    if let Some((pos, plist)) = table_for(&c, "positioning")? {
        let pid = field_of(plist, "id")?;
        let names = ["StartOffsetX", "StartOffsetY", "StartOffsetZ", "EndOffsetX", "EndOffsetY", "EndOffsetZ"];
        let mut fs: Vec<&'static Field> = Vec::new();
        for n in names {
            fs.push(field_of(plist, n)?);
        }
        for rec in &pos.records {
            let key = num_of(read_value(rec, pid)?) as u32;
            let mut v = [0.0f64; 6];
            for (k, f) in fs.iter().enumerate() {
                v[k] = num_of(read_value(rec, f)?);
            }
            offsets.insert(key, v);
        }
    }
    let f_pos = field_of(list, "PositioningAttrId")?;
    // members whose section has no table and is drawn by rule, by profile, said in the import's warnings
    let mut approximate: Vec<(String, usize)> = Vec::new();

    for rec in &members.records {
        let attr = match attrs.get(&(num_of(read_value(rec, f_attr)?) as u32)) {
            Some(a) => a,
            None => {
                skipped.count("member without attributes", 1.0);
                continue;
            }
        };
        if is_concrete(&attr.material) {
            skipped.count("concrete part", 1.0);
            continue;
        }
        let frame = csys.get(&(num_of(read_value(rec, f_csys)?) as u32));
        let length = num_of(read_value(rec, fl)?);
        let frame = match frame {
            Some(f) if length > 0.0 => *f,
            _ => {
                skipped.count("member without a frame", 1.0);
                continue;
            }
        };
        let mut origin: V3 = [num_of(read_value(rec, fx)?), num_of(read_value(rec, fy)?), num_of(read_value(rec, fz)?)];
        if is_contour_plate(&attr.profile) {
            // a contour plate: its outline and thickness; chamfers are not applied
            let t = plate_thickness(&attr.profile);
            let geo = num_of(read_value(rec, f_geo)?) as u32;
            let outline = match nodes.get(&geo) {
                Some(&(geometry, ty)) if ty == 1.0 => polys.get(&geometry),
                _ => None,
            };
            let pts = outline.and_then(|o| contour_outline(o));
            let t = match (pts.as_ref(), t) {
                (Some(_), Some(t)) if t != 0.0 && !t.is_nan() && t <= 1000.0 => t,
                _ => {
                    skipped.count("unread contour plate", 1.0);
                    continue;
                }
            };
            let pts = pts.unwrap_or_default();
            let name = format!("{} {}", if attr.name.is_empty() { "plate" } else { attr.name.as_str() }, attr.profile);
            parts.push(part_value(&js::trim(&name).to_string(), plate_faces(origin, frame.0, frame.1, &pts, t), attr.cls));
            continue;
        }
        let Some(section) = section(&attr.profile) else {
            skipped.count("profile not read yet", 1.0);
            continue;
        };
        if section.source == crate::profile::Source::Rule {
            match approximate.iter_mut().find(|(p, _)| *p == attr.profile) {
                Some(slot) => slot.1 += 1,
                None => approximate.push((attr.profile.clone(), 1)),
            }
        }
        let mut len = length;
        let off = offsets.get(&(num_of(read_value(rec, f_pos)?) as u32));
        if let Some(off) = off {
            // start offset moves the start along X, Y and Z; the end offset moves the end along X only
            let x = norm(frame.0);
            let y = norm(frame.1);
            let z = norm(cross(x, y));
            let (sx, sy, sz, ex) = (off[0], off[1], off[2], off[3]);
            origin = [0, 1, 2].map(|k| origin[k] + x[k] * sx + y[k] * sy + z[k] * sz);
            len = length - sx + ex;
        }
        let faces = sweep_section(origin, frame.0, frame.1, len, &section);
        let name = format!("{} {}", if attr.name.is_empty() { "member" } else { attr.name.as_str() }, attr.profile);
        parts.push(part_value(&js::trim(&name).to_string(), faces, attr.cls));
    }

    let warnings: Vec<Value> = approximate
        .iter()
        .map(|(profile, n)| {
            let who = if *n == 1 { "1 member".to_string() } else { format!("{n} members") };
            Value::Str(format!("{who} of {profile} drawn with an approximate section (no table for it yet)"))
        })
        .collect();

    let mut skipped_obj = Obj::new();
    for (k, n) in &skipped.0 {
        skipped_obj.put(k, *n);
    }
    let mut out = Obj::new()
        .set("parts", Value::Arr(parts))
        .set("skipped", Value::Obj(skipped_obj.0))
        .set("frame", Obj::new().set("mm", 1.0).set("yUp", false));
    if !warnings.is_empty() {
        out.put("warnings", Value::Arr(warnings));
    }
    Ok(out.into())
}

/// /^CONCRET/i on the material
fn is_concrete(material: &str) -> bool {
    let b = material.as_bytes();
    b.len() >= 7 && b[..7].eq_ignore_ascii_case(b"CONCRET")
}

/// /^CH\d/ on the profile with whitespace removed and upper-cased
fn is_contour_plate(profile: &str) -> bool {
    let norm: String = js::trim(profile).to_uppercase().chars().filter(|&c| !js::is_space(c)).collect();
    let b = norm.as_bytes();
    b.len() >= 3 && &b[..2] == b"CH" && b[2].is_ascii_digit()
}

fn faces_value(faces: &[[f64; 9]]) -> Value {
    Value::Arr(faces.iter().map(|f| Value::Nums(f.to_vec())).collect())
}

fn part_value(name: &str, faces: Vec<[f64; 9]>, cls: f64) -> Value {
    Obj::new()
        .set("name", name)
        .set("faces", faces_value(&faces))
        .set("tag", format!("Tekla class {}", num_to_string(cls)))
        .into()
}
