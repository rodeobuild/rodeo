//! The AMF reader (../../src/read.ts), step for step, so it gives the TypeScript's MeshModel exactly: each object's
//! volumes as parts, coloured by the most specific colour the file gives, and each constellation's placed copies.
//! read.ts says what each step is for; this follows it line for line with JavaScript's number and text rules
//! (rodeo_format::js). Constellation loops are left out (read.ts's onPath), as the TypeScript now does.

use crate::flat;
use rodeo_codecs::unzip::unzip;
use rodeo_codecs::xml::{attr, child, children_named, parse_xml, XmlNode};
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use std::collections::{HashMap, HashSet};
use std::f64::consts::PI;

/// How many constellations deep a placed copy may nest before it is left out.
const MAX_DEPTH: usize = 16;

/// The millimetres in each unit the root's `unit` names (read.ts's UNIT_MM, an own key only).
fn unit_mm(unit: &str) -> Option<f64> {
    Some(match unit {
        "micron" => 0.001,
        "millimeter" => 1.0,
        "centimeter" => 10.0,
        "inch" => 25.4,
        "feet" | "foot" => 304.8,
        "meter" => 1000.0,
        _ => return None,
    })
}

/// A colour as the file gives it (0..1 channels; alpha 1 when it gives none).
#[derive(Clone, Copy, Debug)]
struct Rgb {
    r: f64,
    g: f64,
    b: f64,
    a: f64,
}

/// A triangle: its three vertex numbers (as Number() reads them: NaN when absent) and its own colour.
struct Tri {
    v: [f64; 3],
    colour: Option<Rgb>,
}

/// A volume: its name, its material, its colour and its triangles.
struct Volume {
    name: Option<String>,
    material: Option<String>,
    colour: Option<Rgb>,
    tris: Vec<Tri>,
}

/// An object: its id, name, colour, its vertex positions (x, y, z flat) and each vertex's colour, where any gives one.
struct Obj3 {
    id: String,
    name: Option<String>,
    colour: Option<Rgb>,
    xyz: Vec<f64>,
    vertex_colour: Option<Vec<Option<Rgb>>>,
    volumes: Vec<Volume>,
}

/// One instance of a constellation: the object it places, its move and its rotations (degrees, about x, y and z).
struct Instance {
    object_id: String,
    mv: [f64; 3],
    turn: [f64; 3],
}

/// The curved and textured triangles counted while reading, for the warnings.
#[derive(Default)]
struct Counts {
    curved: usize,
    textured: usize,
}

// ---- matrices (column vectors, row-major, as the VRML reader has them) ----

type M4 = [f64; 16];

/// read.ts's mul: each entry summed from 0 in the same order.
fn mul(a: &M4, b: &M4) -> M4 {
    let mut out = [0.0f64; 16];
    for r in 0..4 {
        for c in 0..4 {
            let mut s = 0.0;
            for k in 0..4 {
                s += a[r * 4 + k] * b[k * 4 + c];
            }
            out[r * 4 + c] = s;
        }
    }
    out
}

const I4: M4 = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];

/// A rotation of `degrees` about the x, y or z axis (0, 1 or 2).
fn axis_turn(axis: usize, degrees: f64) -> M4 {
    let a = (degrees * PI) / 180.0;
    let c = js::cos(a);
    let s = js::sin(a);
    match axis {
        0 => [1.0, 0.0, 0.0, 0.0, 0.0, c, -s, 0.0, 0.0, s, c, 0.0, 0.0, 0.0, 0.0, 1.0],
        1 => [c, 0.0, s, 0.0, 0.0, 1.0, 0.0, 0.0, -s, 0.0, c, 0.0, 0.0, 0.0, 0.0, 1.0],
        _ => [c, -s, 0.0, 0.0, s, c, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0],
    }
}

/// The placement of an instance: its move, then its rotations about z, y and x (read.ts's order of mul).
fn placement(inst: &Instance) -> M4 {
    let mut m = I4;
    let [x, y, z] = inst.mv;
    m = mul(&m, &[1.0, 0.0, 0.0, x, 0.0, 1.0, 0.0, y, 0.0, 0.0, 1.0, z, 0.0, 0.0, 0.0, 1.0]);
    m = mul(&m, &axis_turn(2, inst.turn[2]));
    m = mul(&m, &axis_turn(1, inst.turn[1]));
    m = mul(&m, &axis_turn(0, inst.turn[0]));
    m
}

// ---- reading the XML ----

/// The text of a named child element as a number, or None when it is absent, empty or not a finite number.
fn num_in(el: Option<&XmlNode>, name: &str) -> Option<f64> {
    let t = js::trim(&child(el?, name)?.text);
    if t.is_empty() {
        return None;
    }
    let v = js::to_number(t);
    v.is_finite().then_some(v)
}

/// A colour element (r, g, b and an optional a), or None when it is absent or lacks r, g or b.
fn colour_of(el: Option<&XmlNode>) -> Option<Rgb> {
    let el = el?;
    let r = num_in(Some(el), "r")?;
    let g = num_in(Some(el), "g")?;
    let b = num_in(Some(el), "b")?;
    Some(Rgb { r, g, b, a: num_in(Some(el), "a").unwrap_or(1.0) })
}

/// The trimmed text of the element's `metadata` with type "name", or None when that is empty or absent.
fn name_of(el: &XmlNode) -> Option<String> {
    let m = children_named(el, "metadata").into_iter().find(|x| attr(x, "type") == Some("name"));
    let t = js::trim(&m?.text);
    (!t.is_empty()).then(|| t.to_string())
}

/// `Number(child(t, name)?.text)`: NaN when the element is absent.
fn number_child(el: &XmlNode, name: &str) -> f64 {
    child(el, name).map_or(f64::NAN, |c| js::to_number(&c.text))
}

fn read_volume(el: &XmlNode, counts: &mut Counts) -> Volume {
    let mut tris = Vec::new();
    for t in children_named(el, "triangle") {
        let v = [number_child(t, "v1"), number_child(t, "v2"), number_child(t, "v3")];
        if t.children.iter().any(|c| c.name == "edge") {
            counts.curved += 1;
        }
        if t.children.iter().any(|c| c.name == "texmap") {
            counts.textured += 1;
        }
        tris.push(Tri { v, colour: colour_of(child(t, "color")) });
    }
    Volume {
        name: name_of(el),
        material: attr(el, "materialid").map(str::to_string),
        colour: colour_of(child(el, "color")),
        tris,
    }
}

fn read_object(el: &XmlNode, index: usize, counts: &mut Counts) -> Obj3 {
    let id = attr(el, "id").map_or_else(|| index.to_string(), str::to_string);
    let mesh = child(el, "mesh");
    let verts = mesh.and_then(|m| child(m, "vertices")).map(|v| children_named(v, "vertex")).unwrap_or_default();
    let mut xyz = Vec::with_capacity(3 * verts.len());
    let mut vcol: Vec<Option<Rgb>> = Vec::with_capacity(verts.len());
    for v in verts {
        let c = child(v, "coordinates");
        xyz.push(num_in(c, "x").unwrap_or(f64::NAN));
        xyz.push(num_in(c, "y").unwrap_or(f64::NAN));
        xyz.push(num_in(c, "z").unwrap_or(f64::NAN));
        vcol.push(colour_of(child(v, "color")));
    }
    let volumes = mesh.map(|m| children_named(m, "volume")).unwrap_or_default().into_iter().map(|v| read_volume(v, counts)).collect();
    Obj3 {
        id,
        name: name_of(el),
        colour: colour_of(child(el, "color")),
        xyz,
        vertex_colour: vcol.iter().any(Option::is_some).then_some(vcol),
        volumes,
    }
}

/// The mean of the colours of the given vertices that have one, or None when none has (read.ts's meanOf).
fn mean_of(cols: Option<&[Option<Rgb>]>, idx: [usize; 3]) -> Option<Rgb> {
    let cols = cols?;
    let mut r = 0.0;
    let mut g = 0.0;
    let mut b = 0.0;
    let mut a = 0.0;
    let mut n = 0usize;
    for i in idx {
        let Some(c) = cols.get(i).copied().flatten() else {
            continue;
        };
        r += c.r;
        g += c.g;
        b += c.b;
        a += c.a;
        n += 1;
    }
    if n == 0 {
        return None;
    }
    let n = n as f64;
    Some(Rgb { r: r / n, g: g / n, b: b / n, a: a / n })
}

/// Number.isInteger
fn is_integer(x: f64) -> bool {
    x.is_finite() && x.trunc() == x
}

/// A colour's key for the part it goes to: each channel's bits, with -0 as 0 (String(-0) is "0", as read.ts keys it).
fn bits(x: f64) -> u64 {
    if x == 0.0 {
        0
    } else if x.is_nan() {
        f64::NAN.to_bits()
    } else {
        x.to_bits()
    }
}

/// One output part being built: its name, its group (in several-object files), its colour, and its faces (nine
/// numbers each, the three corners' x, y, z, flat).
struct PartAcc {
    name: String,
    group: Option<String>,
    colour: Option<Rgb>,
    coords: Vec<f64>,
}

/// The parts and the skipped counts, as read.ts's accumulators. Parts keep their first-made order; a part is keyed by
/// its group and name (interned as one prefix per volume) and its colour's bits.
struct Acc {
    parts: Vec<PartAcc>,
    index: HashMap<(usize, Option<[u64; 4]>), usize>,
    prefixes: HashMap<String, usize>,
    skipped: Vec<(&'static str, f64)>,
}

impl Acc {
    fn skip(&mut self, kind: &'static str) {
        match self.skipped.iter_mut().find(|(k, _)| *k == kind) {
            Some((_, n)) => *n += 1.0,
            None => self.skipped.push((kind, 1.0)),
        }
    }
}

/// Everything the placed objects and constellations are read from.
struct Ctx<'a> {
    objects: &'a [Obj3],
    object_index: &'a HashMap<String, usize>,
    cons: &'a [(String, Vec<Instance>)],
    cons_index: &'a HashMap<String, usize>,
    materials: &'a HashMap<String, Option<Rgb>>,
    multi: bool,
}

fn emit_object(o: &Obj3, m: &M4, cx: &Ctx, acc: &mut Acc) {
    let n = o.xyz.len() / 3;
    let group_name = o.name.clone().unwrap_or_else(|| format!("Object {}", o.id));
    for vol in &o.volumes {
        let part_name = vol.name.clone().unwrap_or_else(|| group_name.clone());
        let material: Option<Rgb> = vol.material.as_ref().and_then(|k| cx.materials.get(k).copied().flatten());
        let prefix = format!("{}\u{1}{}", if cx.multi { group_name.as_str() } else { "" }, part_name);
        let next = acc.prefixes.len();
        let pid = *acc.prefixes.entry(prefix).or_insert(next);
        for t in &vol.tris {
            let [a, b, c] = t.v;
            let ok = [a, b, c].iter().all(|&v| is_integer(v) && v >= 0.0 && v < n as f64 && o.xyz[3 * (v as usize)].is_finite());
            if !ok {
                acc.skip("bad face");
                continue;
            }
            let idx = [a as usize, b as usize, c as usize];
            let corners = idx.map(|v| {
                let x = o.xyz[3 * v];
                let y = o.xyz[3 * v + 1];
                let z = o.xyz[3 * v + 2];
                [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]]
            });
            // the most specific colour: the triangle's, its vertices' mean, the volume's, the material's, the object's
            let colour = t.colour.or_else(|| mean_of(o.vertex_colour.as_deref(), idx)).or(vol.colour).or(material).or(o.colour);
            let ck = colour.map(|c| [bits(c.r), bits(c.g), bits(c.b), bits(c.a)]);
            let pos = match acc.index.get(&(pid, ck)) {
                Some(&p) => p,
                None => {
                    let p = acc.parts.len();
                    acc.parts.push(PartAcc {
                        name: part_name.clone(),
                        group: cx.multi.then(|| group_name.clone()),
                        colour,
                        coords: Vec::new(),
                    });
                    acc.index.insert((pid, ck), p);
                    p
                }
            };
            let part = &mut acc.parts[pos];
            for corner in corners {
                part.coords.extend_from_slice(&corner);
            }
        }
    }
}

fn emit_ref(cx: &Ctx, id: &str, m: &M4, depth: usize, on_path: &mut [bool], acc: &mut Acc) {
    if depth > MAX_DEPTH {
        acc.skip("constellation too deep");
        return;
    }
    if let Some(&oi) = cx.object_index.get(id) {
        emit_object(&cx.objects[oi], m, cx, acc);
        return;
    }
    if let Some(&ci) = cx.cons_index.get(id) {
        if on_path[ci] {
            acc.skip("constellation loops");
            return;
        }
        on_path[ci] = true;
        for inst in &cx.cons[ci].1 {
            let placed_m = mul(m, &placement(inst));
            emit_ref(cx, &inst.object_id, &placed_m, depth + 1, on_path, acc);
        }
        on_path[ci] = false;
        return;
    }
    acc.skip("missing object");
}

/// The `unit`-less error text for a zip that will not open or has no AMF file, as read.ts throws them.
fn zip_text(bytes: &[u8]) -> Result<String, String> {
    let zip = unzip(bytes).map_err(|_| "it isn't an AMF file (a zip that will not open)".to_string())?;
    let names = zip.names();
    // the Map's keys are the names in first-seen order, its value for a name the last file of that name
    let first = names
        .iter()
        .position(|n| n.to_lowercase().ends_with(".amf"))
        .ok_or_else(|| "no AMF file in this zip".to_string())?;
    let name = names[first];
    let last = names.iter().rposition(|n| *n == name).unwrap_or(first);
    let data = zip.read_at(last)?;
    Ok(js::decode_utf8(&data))
}

/// An AMF file's meshes as a MeshModel: its objects, each volume's triangles coloured, and its constellations' placed
/// copies, in millimetres or the root's unit with z up. Err with the message read.ts throws when the file is refused.
pub fn parse_amf(bytes: &[u8]) -> Result<Value, String> {
    let text = if bytes.first() == Some(&0x50) && bytes.get(1) == Some(&0x4b) {
        zip_text(bytes)?
    } else {
        js::decode_utf8(bytes)
    };
    let root = parse_xml(&text).map_err(|_| "it isn't an AMF file (not XML)".to_string())?;
    if root.name != "amf" {
        return Err("it isn't an AMF file".into());
    }

    let mut warnings: Vec<String> = Vec::new();
    let unit_raw = attr(&root, "unit");
    let unit = unit_raw.unwrap_or("millimeter").to_lowercase();
    let mm = match unit_mm(&unit) {
        Some(v) => v,
        None => {
            warnings.push(format!("unit {} is not one AMF names; read as millimetres", unit_raw.unwrap_or("")));
            1.0
        }
    };

    let mut counts = Counts::default();
    let mut object_order: Vec<Obj3> = Vec::new();
    let mut object_index: HashMap<String, usize> = HashMap::new();
    for (i, el) in children_named(&root, "object").into_iter().enumerate() {
        let o = read_object(el, i, &mut counts);
        object_index.insert(o.id.clone(), object_order.len());
        object_order.push(o);
    }
    let mut materials: HashMap<String, Option<Rgb>> = HashMap::new();
    for m in children_named(&root, "material") {
        if let Some(id) = attr(m, "id") {
            materials.insert(id.to_string(), colour_of(child(m, "color")));
        }
    }
    // a constellation's key is kept at its first place, its value is the last one given
    let mut cons: Vec<(String, Vec<Instance>)> = Vec::new();
    let mut cons_index: HashMap<String, usize> = HashMap::new();
    for c in children_named(&root, "constellation") {
        let insts: Vec<Instance> = children_named(c, "instance")
            .into_iter()
            .map(|i| Instance {
                object_id: attr(i, "objectid").unwrap_or("").to_string(),
                mv: [num_in(Some(i), "deltax").unwrap_or(0.0), num_in(Some(i), "deltay").unwrap_or(0.0), num_in(Some(i), "deltaz").unwrap_or(0.0)],
                turn: [num_in(Some(i), "rx").unwrap_or(0.0), num_in(Some(i), "ry").unwrap_or(0.0), num_in(Some(i), "rz").unwrap_or(0.0)],
            })
            .collect();
        let key = attr(c, "id").map_or_else(|| format!("constellation {}", cons.len() + 1), str::to_string);
        match cons_index.get(&key) {
            Some(&i) => cons[i].1 = insts,
            None => {
                cons_index.insert(key.clone(), cons.len());
                cons.push((key, insts));
            }
        }
    }
    // a constellation or an object that another constellation places is not printed on its own
    let mut placed: HashSet<&str> = HashSet::new();
    for (_, insts) in &cons {
        for i in insts {
            placed.insert(i.object_id.as_str());
        }
    }
    let multi = object_order.len() > 1;

    let mut acc = Acc { parts: Vec::new(), index: HashMap::new(), prefixes: HashMap::new(), skipped: Vec::new() };
    let cx = Ctx { objects: &object_order, object_index: &object_index, cons: &cons, cons_index: &cons_index, materials: &materials, multi };
    let mut on_path = vec![false; cons.len()];
    for o in cx.objects {
        if !placed.contains(o.id.as_str()) {
            emit_object(o, &I4, &cx, &mut acc);
        }
    }
    for (id, insts) in cx.cons {
        if !placed.contains(id.as_str()) {
            for inst in insts {
                let m = placement(inst);
                emit_ref(&cx, &inst.object_id, &m, 1, &mut on_path, &mut acc);
            }
        }
    }

    if counts.curved > 0 {
        warnings.push(format!("{} curved triangles are read as flat ones", counts.curved));
    }
    if counts.textured > 0 {
        warnings.push(format!("textures are not read: {} triangles keep their colour and no texture", counts.textured));
    }
    if acc.parts.is_empty() {
        return Err("no meshes in this AMF file".into());
    }

    let parts: Vec<Value> = acc
        .parts
        .into_iter()
        .map(|p| {
            let (xyz, starts) = flat::runs(&p.coords, 9);
            Obj::new()
                .set("name", p.name)
                .set("xyz", Value::F64s(xyz))
                .set("starts", Value::U32s(starts))
                .set_opt("group", p.group)
                .set_opt("color", p.colour.map(|c| Obj::new().set("r", c.r).set("g", c.g).set("b", c.b)))
                .set_opt("opacity", p.colour.filter(|c| c.a < 1.0).map(|c| c.a))
                .into()
        })
        .collect();
    let mut skipped = Obj::new();
    for (kind, n) in &acc.skipped {
        skipped = skipped.set(kind, *n);
    }
    let mut out = Obj::new()
        .set("parts", Value::Arr(parts))
        .set("skipped", skipped)
        .set("frame", Obj::new().set("mm", mm).set("yUp", false));
    if !warnings.is_empty() {
        out = out.set("warnings", Value::from(warnings));
    }
    Ok(out.into())
}
