//! stairParts.ts, step for step: the bodies of a stair's tread, riser and stringer parts when their scripts draw nothing
//! (stairPartBodies), and the turn a stair part is drawn at (stairPartAngle). Slice G2 of the archicad port: probe ops
//! 423 and 424 (host_inputs.rs routes them here), each over a batch of placed parts.
//!
//! The bodies are closed faces in metres in the part's frame: a prism of the tread's outline (triangulated by the GDL
//! polygon triangulator, gdl/polygon.rs), a riser's prism under its tread, and a stringer's section along its path.
//! Each face is {pts: [[x, y, z], ...], material} and a body is {faces, closed: true}, as the TypeScript gives them.
//! The TypeScript's own helpers (solid, prism, hexa, row, numOf, param) are ported as they are; the read's pieces come
//! from component_globals.rs (the stairs, the placed parts with their library part and parameters, the materials).

use crate::bodies::V3;
use crate::component_globals::{component_angle, component_globals, read_of, stringer_band, Out, Placed, Read};
use crate::gdl::polygon::triangulate;
use rodeo_format::{js, Obj, Value};

/// SUBTYPE.stairTread, stairRiser, stairStructure and stairBeam (libparts.ts): the main GUIDs, upper case.
const STAIR_TREAD: &str = "67D5BED0-B0D1-4A6B-8B1A-F96539D4715D";
const STAIR_RISER: &str = "0E7556FF-E931-4E29-A31B-0FF0DFA71CDF";
const STAIR_STRUCTURE: &str = "C49562BE-4476-4E27-972E-43873A9CC930";
const STAIR_BEAM: &str = "F938E33A-329D-4A36-BE3E-85E126820996";

/// A face of any number of corners (a quad in hexa, a triangle in the prism).
type Face = Vec<V3>;

/// The entry at i of a row, NaN past its end (the TypeScript's undefined, read as a number).
fn at_or_nan(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(f64::NAN)
}

/// solid(faces, material): one closed body in surface `material` (undefined → 0), or none for no faces.
pub fn solid(faces: Vec<Face>, material: Option<f64>) -> Vec<Value> {
    if faces.is_empty() {
        return Vec::new();
    }
    let m = material.unwrap_or(0.0);
    let fs: Vec<Value> = faces
        .into_iter()
        .map(|pts| Value::from(Obj::new().set("pts", Value::Arr(pts.into_iter().map(|p| Value::Nums(p.to_vec())).collect())).set("material", m)))
        .collect();
    vec![Value::from(Obj::new().set("faces", Value::Arr(fs)).set("closed", true))]
}

/// prism(outline, z0, z1): the closed prism of a plan outline (counter-clockwise or not) from z0 to z1.
fn prism(outline: &[[f64; 2]], z0: f64, z1: f64) -> Vec<Face> {
    // a point the one before it repeats is dropped (the TypeScript filters against the original outline)
    let mut ring: Vec<[f64; 2]> = outline
        .iter()
        .enumerate()
        .filter(|(i, p)| *i == 0 || js::hypot2(p[0] - outline[i - 1][0], p[1] - outline[i - 1][1]) > 1e-9)
        .map(|(_, p)| *p)
        .collect();
    if ring.len() > 1 {
        let (first, last) = (ring[0], ring[ring.len() - 1]);
        if js::hypot2(first[0] - last[0], first[1] - last[1]) <= 1e-9 {
            ring.pop();
        }
    }
    if ring.len() < 3 || !(z1 > z0) {
        return Vec::new();
    }
    let n = ring.len();
    let mut area = 0.0;
    for i in 0..n {
        area += ring[i][0] * ring[(i + 1) % n][1] - ring[(i + 1) % n][0] * ring[i][1];
    }
    if area.abs() < 1e-12 {
        return Vec::new();
    }
    if area < 0.0 {
        ring.reverse();
    }
    let mut faces: Vec<Face> = Vec::new();
    for [a, b, c] in triangulate(std::slice::from_ref(&ring)) {
        let at = |i: usize, z: f64| -> V3 { [ring[i][0], ring[i][1], z] };
        faces.push(vec![at(a, z1), at(b, z1), at(c, z1)]);
        faces.push(vec![at(c, z0), at(b, z0), at(a, z0)]);
    }
    for i in 0..n {
        let p = ring[i];
        let q = ring[(i + 1) % n];
        faces.push(vec![[p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], [p[0], p[1], z1]]);
    }
    faces
}

/// hexa(a, b, c, d, e, f, g, h): a closed box between eight corners (bottom a b c d, top e f g h above them).
fn hexa(a: V3, b: V3, c: V3, d: V3, e: V3, f: V3, g: V3, h: V3) -> Vec<Face> {
    vec![vec![d, c, b, a], vec![e, f, g, h], vec![a, b, f, e], vec![b, c, g, f], vec![c, d, h, g], vec![d, a, e, h]]
}

/// row(a, r): the r-th row (1-based) of a GDL table's data, as numbers (cols 0 reads as 1 column).
fn row(data: &[f64], cols: usize, r: usize) -> Vec<f64> {
    let cols = if cols == 0 { 1 } else { cols };
    let start = ((r - 1) * cols).min(data.len());
    let end = (r * cols).min(data.len());
    data[start..end].to_vec()
}

/// A GDL table in the globals: its rows, its columns and its data.
fn table<'a>(g: &'a Out, key: &str) -> Option<(usize, usize, &'a Value)> {
    let (_, v) = g.0.iter().find(|(k, _)| *k == key)?;
    let (rows, cols) = (v.get("rows").as_f64()? as usize, v.get("cols").as_f64()? as usize);
    Some((rows, cols, v.get("data")))
}

/// A global number: the value of a key set to a finite number (numOf).
fn global_num(g: &Out, key: &str) -> Option<f64> {
    let (_, v) = g.0.iter().find(|(k, _)| *k == key)?;
    v.as_f64().filter(|x| x.is_finite())
}

/// surfaceOfBuildingMaterial(read, index): the first building material with that index's surface (None: undefined).
fn surface_of(read: &Read, index: f64) -> Option<f64> {
    read.materials.iter().find(|(i, _)| *i == index).and_then(|(_, s)| *s)
}

/// param(part, name): the part's first parameter with that name (case-insensitive), as a finite number (numOf's).
fn param(part: &Placed, name: &str) -> Option<f64> {
    let want = crate::jsx::lower_str(&name);
    part.params.iter().find(|(n, _)| crate::jsx::lower_str(&n) == want).and_then(|(_, v)| *v)
}

/// beamSurface(read, part): a stringer's or beam's own surface, else its building material's.
fn beam_surface(read: &Read, part: &Placed) -> Option<f64> {
    match param(part, "matBeamLeft") {
        Some(s) if s > 0.0 => Some(s),
        _ => param(part, "bmatBeam").and_then(|b| surface_of(read, b)),
    }
}

/// flightStringerBodies(read, part): the body of a straight flight's stringer, from its own records, in its frame; none for
/// any other part.
pub fn flight_stringer_bodies(read: &Read, part: &Placed) -> Vec<Value> {
    let Some(band) = stringer_band(read, part) else { return Vec::new() };
    let turn = stair_part_angle(read, part);
    let (c, sn) = (js::cos(turn), js::sin(turn));
    let into = |x: f64, y: f64| -> [f64; 2] { [c * x + sn * y, -sn * x + c * y] };
    let [ax, ay] = into(band.at.x, band.at.y);
    let [dx, dy] = into(band.dir.x, band.dir.y);
    // the outline stands in the plane along the flight and up; the prism's third axis is to the flight's right
    let (w0, w1) = if band.side > 0.0 { (-band.width, 0.0) } else { (0.0, band.width) };
    let faces = prism(&band.outline, w0, w1)
        .into_iter()
        .map(|f| f.into_iter().map(|[s, z, w]| -> V3 { [ax + dx * s + dy * w, ay + dy * s - dx * w, z] }).collect())
        .collect();
    solid(faces, beam_surface(read, part))
}

/// stairPartBodies(read, part): the bodies of a tread, riser or stringer part, in its frame; none when the part is none
/// of these or its stair gives it nothing.
pub fn stair_part_bodies(read: &Read, part: &Placed) -> Vec<Value> {
    let Some(g) = component_globals(read, part) else { return Vec::new() };
    // which part it is by its subtype, else by its English name
    let name = crate::jsx::lower_str(part.lib_file.as_deref().unwrap_or(""));
    let subtype = part.lib_subtype.as_deref();
    let is_tread = subtype == Some(STAIR_TREAD) || name.contains("tread");
    let is_riser = subtype == Some(STAIR_RISER) || name.contains("riser");
    let is_structure = subtype == Some(STAIR_STRUCTURE)
        || subtype == Some(STAIR_BEAM)
        || ["stringer", "structure", "support", "cantilever", "beam"].iter().any(|w| name.contains(w));
    let material = param(part, "structureBMat").and_then(|b| surface_of(read, b));

    if is_tread {
        if let Some((rows, cols, data)) = table(&g, "STAIR_TREAD_GEOMETRY") {
            let data = data.nums().unwrap_or_default();
            let outline: Vec<[f64; 2]> = (1..=rows)
                .map(|r| {
                    let v = row(&data, cols, r);
                    [v.first().copied().unwrap_or(f64::NAN), v.get(1).copied().unwrap_or(f64::NAN)]
                })
                .collect();
            let th = global_num(&g, "TREAD_THICKNESS").unwrap_or(0.04);
            return solid(prism(&outline, -th, 0.0), material);
        }
    }

    if is_riser {
        if let Some((rows, cols, data)) = table(&g, "STAIR_RISER_GEOMETRY") {
            if rows >= 2 {
                let data = data.nums().unwrap_or_default();
                let h = global_num(&g, "RISER_HEIGHT").unwrap_or(0.0);
                let t = global_num(&g, "RISER_THICKNESS").unwrap_or(0.02);
                if !(h > 0.0) {
                    return Vec::new();
                }
                let first = row(&data, cols, 1);
                let last = row(&data, cols, rows);
                let (x0, y0) = (at_or_nan(&first, 0), at_or_nan(&first, 1));
                let (x1, y1) = (at_or_nan(&last, 0), at_or_nan(&last, 1));
                // the riser's face on its step line, its thickness back under the tread above (along +y)
                let outline = [[x0, y0], [x1, y1], [x1, y1 + t], [x0, y0 + t]];
                return solid(prism(&outline, -h, 0.0), material);
            }
        }
    }

    if is_structure {
        if let Some((rows, cols, data)) = table(&g, "STAIR_STRUCTURE_GEOMETRY") {
            if rows >= 2 {
                let data = data.nums().unwrap_or_default();
                // a stringer's width, or a beam's (its top flange's)
                let w = js::max(param(part, "ac_stairStructureWidth").unwrap_or(param(part, "wBeamTop").unwrap_or(0.05)), 0.001);
                let depth = js::max(param(part, "ac_stairStructureThickness").unwrap_or(0.2), 0.001);
                let mat = beam_surface(read, part);
                let mut pts: Vec<V3> = Vec::new();
                for r in 1..=rows {
                    let v = row(&data, cols, r);
                    let p: V3 = [v.first().copied().unwrap_or(f64::NAN), v.get(1).copied().unwrap_or(f64::NAN), v.get(2).copied().unwrap_or(f64::NAN)];
                    if p.iter().all(|x| x.is_finite()) && pts.last().is_none_or(|l| js::hypot3(p[0] - l[0], p[1] - l[1], p[2] - l[2]) > 1e-6) {
                        pts.push(p);
                    }
                }
                let mut faces: Vec<Face> = Vec::new();
                for i in 0..pts.len().saturating_sub(1) {
                    let (p, q) = (pts[i], pts[i + 1]);
                    let len = js::hypot2(q[0] - p[0], q[1] - p[1]);
                    if len < 1e-9 {
                        continue;
                    }
                    // across the path in plan, half the width each side; the top at the path, the depth below it
                    let nx = (-(q[1] - p[1]) / len) * (w / 2.0);
                    let ny = ((q[0] - p[0]) / len) * (w / 2.0);
                    let at = |o: V3, s: f64, dz: f64| -> V3 { [o[0] + s * nx, o[1] + s * ny, o[2] + dz] };
                    faces.extend(hexa(
                        at(p, -1.0, -depth),
                        at(q, -1.0, -depth),
                        at(q, 1.0, -depth),
                        at(p, 1.0, -depth),
                        at(p, -1.0, 0.0),
                        at(q, -1.0, 0.0),
                        at(q, 1.0, 0.0),
                        at(p, 1.0, 0.0),
                    ));
                }
                return solid(faces, mat);
            }
        }
    }
    Vec::new()
}

/// stairPartAngle(read, part): the turn a stair part is drawn at, its stair's when its stair gives one.
pub fn stair_part_angle(read: &Read, part: &Placed) -> f64 {
    component_angle(read, part).unwrap_or(part.angle)
}

/// The probe operations (419, 423 and 424, routed by host_inputs.rs). Each input is {read, parts} as component_globals.rs's
/// probe, with each placed part's lib and params; 423 gives one list of bodies per part (stairPartBodies), 419 too
/// (flightStringerBodies), 424 one angle per part.
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let read_v = input.get("read");
    let indices = input.get("parts").nums().unwrap_or_default();
    // for the bodies, every placed part has its parameters as a list (the TypeScript's part.params.find throws without
    // one); the angle reads no parameter
    let params_ok = op == 424 || read_v.get("objects").as_arr().unwrap_or(&[]).iter().all(|o| matches!(o.get("params"), Value::Arr(_)));
    let read = read_of(read_v);
    let in_range = indices.iter().all(|&i| i >= 0.0 && (i as usize) < read.objects.len() && i.fract() == 0.0);
    if !params_ok || !in_range {
        // a shape this crate does not read: the TypeScript gives the answer
        return Err(rodeo_format::wasm::to_typescript("a stair part's parameters or its read are not in the probe's shape"));
    }
    let parts: Vec<&Placed> = indices.iter().map(|&i| &read.objects[i as usize]).collect();
    Ok(match op {
        423 => Value::Arr(parts.iter().map(|p| Value::Arr(stair_part_bodies(&read, p))).collect()),
        419 => Value::Arr(parts.iter().map(|p| Value::Arr(flight_stringer_bodies(&read, p))).collect()),
        424 => Value::Arr(parts.iter().map(|p| Value::Num(stair_part_angle(&read, p))).collect()),
        _ => return Err(format!("no operation {op}")),
    })
}
