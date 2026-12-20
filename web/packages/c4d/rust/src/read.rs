//! read.ts: the Cinema 4D scene reader. The header (bytes 0 to 7 the magic, 8 to 11 the release as release*1000 + build,
//! byte 30 a level byte); the polygon objects (a START chunk whose first INT32 is 5100, its polygon data in the chunk
//! after it: Tpoint 5600 with three double arrays, Tpolygon 5604 with four INT32 arrays); and the primitives and their
//! materials. Centimetres, y up, the polygons as triangles, with each triangle's corners reversed after z is negated.

use crate::flat::Faces;
use crate::materials::{materials, wrapper_colours};
use crate::primitives::{place_point, primitive_tris, primitives, Param, Params, V3};
use crate::walk::{find_chunk, f64_at, i32_at, walk, ArrayInfo, Item, Walk};
use rodeo_format::{Obj, Value};

const MAGIC: &[u8] = b"QC4DC4D6";
const OPOLYGON: i32 = 5100;
const TPOINT: u32 = 5600;
const TPOLYGON: u32 = 5604;
const FBX: &str = "Export FBX from Cinema 4D, then import that.";

/// The header fields the reader reads.
pub struct Header {
    /// the release number as the file has it: release*1000 + build (or year*1000 + build from 2026)
    pub release: u32,
    /// the release as text, e.g. "R20.029" or "2026.400"
    pub version: String,
    /// the level byte at offset 30: 1 in R12, 2 from R13 on
    pub level: u8,
}

/// c4dVersion(): the release as text: R12.036 before 2026's build numbers, then the year and build (2026.400).
pub fn c4d_version(release: u32) -> String {
    let major = release / 1000;
    let build = format!("{:03}", release % 1000);
    if release < 100000 {
        format!("R{major}.{build}")
    } else {
        format!("{major}.{build}")
    }
}

/// c4dHeader(): the header of a Cinema 4D file, or None when the bytes are not one.
pub fn c4d_header(bytes: &[u8]) -> Option<Header> {
    if bytes.len() < 32 || &bytes[..MAGIC.len()] != MAGIC {
        return None;
    }
    let release = ((bytes[8] as u32) << 24) | ((bytes[9] as u32) << 16) | ((bytes[10] as u32) << 8) | bytes[11] as u32;
    Some(Header { release, version: c4d_version(release), level: bytes[30] })
}

/// C4dPolygonObject: a polygon object's name, its offset, the offset of the wrapper it sits in (-1 when none), its
/// points and its polygons (four point indices each, c == d for a triangle).
struct PolyObject {
    name: String,
    at: usize,
    wrapper: i64,
    points: Vec<V3>,
    polygons: Vec<[i32; 4]>,
}

fn poly_visit(w: &Walk, parent: usize, wrapper: i64, bytes: &[u8], objects: &mut Vec<PolyObject>, unread: &mut usize) -> Result<(), String> {
    let kids = w.kids(parent);
    for k in 0..kids.len() {
        let node = kids[k];
        if let Some(Item::I32 { value: OPOLYGON, .. }) = w.nodes[node].items.first() {
            let name = w.first_str(node).unwrap_or("").to_string();
            let next = kids.get(k + 1).copied();
            let point = next.and_then(|n| find_chunk(w, n, TPOINT, 3));
            let polygon = next.and_then(|n| find_chunk(w, n, TPOLYGON, 4));
            match (point, polygon) {
                (Some(p), Some(g)) => objects.push(read_object(w, bytes, &name, w.nodes[node].at, p, g, wrapper)?),
                _ => *unread += 1,
            }
        }
        let inner = if w.nodes[node].id == 5154 { w.nodes[node].at as i64 } else { wrapper };
        poly_visit(w, node, inner, bytes, objects, unread)?;
    }
    Ok(())
}

/// readObject(): a polygon object's points and polygons from its two chunks.
fn read_object(w: &Walk, bytes: &[u8], name: &str, at: usize, point_chunk: usize, polygon_chunk: usize, wrapper: i64) -> Result<PolyObject, String> {
    let pa: Vec<ArrayInfo> = w.arrays(point_chunk).into_iter().take(3).collect();
    let ga: Vec<ArrayInfo> = w.arrays(polygon_chunk).into_iter().take(4).collect();
    let count = pa[0].count;
    if pa.iter().any(|a| a.count != count || a.element_size != 8) {
        return Err(format!("object {name}: point arrays disagree"));
    }
    if ga.iter().any(|a| a.count != ga[0].count || a.element_size != 4) {
        return Err(format!("object {name}: polygon arrays disagree"));
    }
    let mut points = Vec::new();
    for k in 0..count {
        points.push([
            f64_at(bytes, pa[0].data_at + 8 * k),
            f64_at(bytes, pa[1].data_at + 8 * k),
            f64_at(bytes, pa[2].data_at + 8 * k),
        ]);
    }
    let mut polygons = Vec::new();
    for k in 0..ga[0].count {
        polygons.push([
            i32_at(bytes, ga[0].data_at + 4 * k),
            i32_at(bytes, ga[1].data_at + 4 * k),
            i32_at(bytes, ga[2].data_at + 4 * k),
            i32_at(bytes, ga[3].data_at + 4 * k),
        ]);
    }
    Ok(PolyObject { name: name.to_string(), at, wrapper, points, polygons })
}

/// c4dPolygonObjects(): the polygon objects of a walked scene, and how many objects it cannot read.
fn polygon_objects(w: &Walk, bytes: &[u8]) -> Result<(Vec<PolyObject>, usize), String> {
    let mut objects = Vec::new();
    let mut unread = 0usize;
    poly_visit(w, w.root, -1, bytes, &mut objects, &mut unread)?;
    Ok((objects, unread))
}

/// flagValue(): a parameter that is a number other than 0.
fn flag_value(p: &Params, id: i32) -> bool {
    matches!(p.get(&id), Some(Param::Num(v)) if *v != 0.0)
}

/// A count under a skipped label, kept in the order each label was first met (as a JavaScript object keeps them).
fn add_count(list: &mut Vec<(String, usize)>, label: &str, n: usize) {
    match list.iter_mut().find(|(k, _)| k == label) {
        Some(entry) => entry.1 += n,
        None => list.push((label.to_string(), n)),
    }
}

struct Part {
    name: String,
    faces: Faces,
    color: Option<V3>,
}

/// The three corners of a triangle, each index checked against the object's points (the TypeScript's message).
fn corners(points: &[V3], idx: [i32; 3], name: &str) -> Result<[V3; 3], String> {
    let mut out = [[0.0; 3]; 3];
    for (k, &i) in idx.iter().enumerate() {
        if i < 0 || i as usize >= points.len() {
            return Err(format!("{name}: polygon index {i} past {} points", points.len()));
        }
        out[k] = points[i as usize];
    }
    Ok(out)
}

/// One triangle as the reader gives it: its corners' points, the corners reversed (so it still faces out) and z negated
/// (Cinema 4D is left-handed), each point's x, y, -z, in the order the TypeScript's flip gives: corner c, b, a.
fn flipped(corners: [V3; 3]) -> [f64; 9] {
    let mut out = [0.0; 9];
    for (k, p) in corners.iter().rev().enumerate() {
        out[3 * k..3 * k + 3].copy_from_slice(&[p[0], p[1], -p[2]]);
    }
    out
}

/// readC4d(bytes, name): the scene's parts (points in centimetres, y up, each polygon as triangles), a MeshFile as
/// read.ts gives it, or the message read.ts throws (naming the release when the file cannot be walked).
pub fn read_c4d(bytes: &[u8], name: &str) -> Result<Value, String> {
    let header = c4d_header(bytes).ok_or_else(|| format!("{name} is not a Cinema 4D file (no QC4DC4D6 header)."))?;
    let w = match walk(bytes) {
        Ok(w) => w,
        Err(e) => return Err(format!("{name} is a Cinema 4D {} scene that Rodeo cannot walk yet ({} at byte {}). {FBX}", header.version, e.message, e.at)),
    };
    let (objects, unread) = polygon_objects(&w, bytes)?;
    let prims = primitives(&w);
    // each object wrapper's colour, from the material its texture tag links to
    let wrapper_colour = wrapper_colours(&w, bytes, &materials(&w));
    if objects.is_empty() && prims.objects.is_empty() {
        return Err(format!(
            "{name} is a Cinema 4D {} scene with no polygon objects or primitives Rodeo can read (its objects are generators, deformers or empty). {FBX}",
            header.version
        ));
    }
    let mut parts: Vec<Part> = Vec::new();
    let mut skipped: Vec<(String, usize)> = Vec::new();
    let mut filleted = 0usize;
    for prim in &prims.objects {
        let Some(tris) = primitive_tris(prim) else {
            add_count(&mut skipped, &prim.kind.to_lowercase(), 1);
            continue;
        };
        if flag_value(&prim.params, 1107) {
            filleted += 1;
        }
        let mut faces = Faces::new();
        for t in &tris {
            faces.push(&flipped([place_point(t[0], prim), place_point(t[1], prim), place_point(t[2], prim)]));
        }
        let color = wrapper_colour.get(&(prim.wrapper as i64)).copied();
        let part_name = if prim.name.is_empty() { prim.kind.to_string() } else { prim.name.clone() };
        parts.push(Part { name: part_name, faces, color });
    }
    for (label, n) in &prims.other {
        add_count(&mut skipped, label, *n);
    }
    for o in &objects {
        let mut faces = Faces::new();
        for &[a, b, c, d] in &o.polygons {
            // a polygon is the triangle (a, b, c) and, unless c == d, (a, c, d)
            faces.push(&flipped(corners(&o.points, [a, b, c], name)?));
            if c != d {
                faces.push(&flipped(corners(&o.points, [a, c, d], name)?));
            }
        }
        let color = wrapper_colour.get(&o.wrapper).copied();
        let part_name = if o.name.is_empty() { format!("Object {}", o.at) } else { o.name.clone() };
        parts.push(Part { name: part_name, faces, color });
    }
    if unread > 0 {
        add_count(&mut skipped, "polygon object", unread);
    }
    let mut parts_v = Vec::new();
    for p in parts {
        let color = p.color.map(|c| Obj::new().set("r", c[0]).set("g", c[1]).set("b", c[2]));
        parts_v.push(Value::from(Obj::new().set("name", p.name).set("xyz", Value::F64s(p.faces.xyz)).set("starts", Value::U32s(p.faces.starts)).set_opt("color", color)));
    }
    let mut skipped_obj = Obj::new();
    for (label, n) in &skipped {
        skipped_obj.put(label.clone(), *n);
    }
    let warnings = (filleted > 0).then(|| {
        let what = if filleted == 1 { "1 cube is".to_string() } else { format!("{filleted} cubes are") };
        vec![format!("{what} drawn without its fillet (rounded edges)")]
    });
    Ok(Obj::new()
        .set("parts", Value::Arr(parts_v))
        .set("skipped", skipped_obj)
        .set("frame", Obj::new().set("mm", 10.0).set("yUp", true))
        .set_opt("warnings", warnings)
        .into())
}
