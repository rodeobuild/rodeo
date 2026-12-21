//! massingShapes.ts in Rust (module 22, op 2201): the levels of a massing model's floors. Each floor is a slab from its
//! level to its level plus the slab's thickness, the levels evenly spaced up the height, and the floors' count is the
//! floor count rounded down and at least one (Math.max(1, Math.floor(floors))). A count above MOST_FLOORS is refused,
//! in both bodies, because the floors are drawn one solid each and more would not finish. The solids themselves (prism)
//! stay in TypeScript between the steps, as the brief for this port says.
//!
//! Op 2201 floorLevels(base, height, floors, slab): [1, then each floor's level and top bottom up], or [0] when refused.
//! The values are the same to the bit: z is base + (i * height) / count, its top is z + slab (JavaScript's operations in
//! the same order), and the count uses Math.floor and Math.max with their JavaScript meanings (NaN stays NaN and draws no
//! floor, as the TypeScript loop does).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Obj;

use crate::railing::P as RP;
use crate::roof_shape::{build_roof, geom_prism_rings, nums, outline_clean, points, roof_problem, section_of, Pt};
use crate::railing::offset_polyline;
use rodeo_format::Value;

/// the most floors a massing is drawn with (MOST_FLOORS in massingShapes.ts)
const MOST_FLOORS: f64 = 1000.0;

fn floats(v: &Value) -> Result<Vec<f64>, String> {
    v.nums().ok_or_else(|| "expected a list of numbers".to_string())
}

/// floorLevels: see the header.
fn floor_levels(base: f64, height: f64, floors: f64, slab: f64) -> Option<Vec<f64>> {
    let count = js::max(1.0, floors.floor());
    if count > MOST_FLOORS {
        return None;
    }
    let mut out = Vec::new();
    // a NaN count draws no floor: the loop's `i < count` is false from the start
    let n = if count.is_nan() { 0 } else { count as usize };
    for i in 0..n {
        let z = base + (i as f64 * height) / count;
        out.push(z);
        out.push(z + slab);
    }
    Some(out)
}

/// The module's operations of this file (see the header).
fn to_railing(p: Pt) -> RP {
    RP { x: p.x, y: p.y }
}

fn from_railing(p: RP) -> Pt {
    Pt { x: p.x, y: p.y }
}

/// The faces as a face count list, the faces' lengths and their coordinates.
fn faces_obj(faces: &[Vec<f64>]) -> Obj {
    let lens: Vec<f64> = faces.iter().map(|f| f.len() as f64).collect();
    let coords: Vec<f64> = faces.iter().flatten().copied().collect();
    Obj::new().set("lens", Value::Nums(lens)).set("coords", Value::F64s(coords))
}

fn flat_of(pts: &[Pt]) -> Vec<f64> {
    pts.iter().flat_map(|p| [p.x, p.y]).collect()
}

/// massing(section, numbers, outline): massingShapes.ts's massing, whole. The section is the roof's cut and thickness
/// (vertical and bearing inset 0), the numbers the base, height, floors, pitched (1 or 0), slope in degrees, overhang,
/// roof thickness, drawFloors (1 or 0), slab thickness and wall thickness. Null when there is no shell, or too many floors.
fn massing(input: &Value) -> Result<Value, String> {
    let section = section_of(input.at(0))?;
    let eave_name = input.at(0).at(0).as_str().unwrap_or("").to_string();
    let a = nums(input.at(1))?;
    if a.len() != 10 {
        return Err(to_typescript("the massing's numbers come as ten"));
    }
    let outline = outline_clean(&points(input.at(2))?);
    let (base, height, floors) = (a[0], a[1], a[2]);
    let (pitched, slope, overhang, roof_t) = (a[3] != 0.0, a[4], a[5], a[6]);
    let (draw_floors, slab_t, wall_t) = (a[7] != 0.0, a[8], a[9]);
    if outline.len() < 3 || !(height > 0.0) {
        return Ok(Value::Null);
    }
    let top = base + height;
    let inner: Option<Vec<Pt>> = if wall_t > 0.0 { offset_polyline(&outline.iter().map(|&p| to_railing(p)).collect::<Vec<_>>(), true, wall_t).map(|v| v.into_iter().map(from_railing).collect()) } else { None };
    let walls = match &inner {
        Some(i) if i.len() == outline.len() => geom_prism_rings(&[outline.clone(), i.clone()], base, top),
        _ => geom_prism_rings(&[outline.clone()], base, top),
    };

    // the floors: each a slab over the inner (or outer) outline, the levels spaced evenly up the height
    let mut floor_faces: Vec<Vec<f64>> = Vec::new();
    if draw_floors && slab_t > 0.0 {
        let count = js::max(1.0, floors.floor());
        if count > MOST_FLOORS {
            return Ok(Value::Null);
        }
        let inside = inner.clone().unwrap_or_else(|| outline.clone());
        let mut i = 0.0;
        while i < count {
            let z = base + (i * height) / count;
            floor_faces.extend(geom_prism_rings(&[inside.clone()], z, z + slab_t));
            i += 1.0;
        }
    }

    // the roof, routed through buildRoof's composition; where that can't be worked out it is drawn flat, and says so
    let pitch = (slope * std::f64::consts::PI) / 180.0;
    let pitched_roof = if pitched && roof_problem(pitch, roof_t, overhang, 0.0, &eave_name, 0.0, outline.len(), 0).is_none() {
        build_roof(&section, pitch, top, overhang, 0.0, &outline, &[], &[])
    } else {
        None
    };
    let (roof, eaves, lines, fell_back) = match pitched_roof {
        Some(r) => (r.faces, r.eaves, r.lines, false),
        None => {
            let eaves = if overhang > 0.0 { offset_polyline(&outline.iter().map(|&p| to_railing(p)).collect::<Vec<_>>(), true, -overhang).map(|v| v.into_iter().map(from_railing).collect()).unwrap_or_else(|| outline.clone()) } else { outline.clone() };
            let roof = geom_prism_rings(&[eaves.clone()], top, top + roof_t);
            (roof, eaves, Vec::new(), pitched)
        }
    };
    let lines_flat: Vec<f64> = lines.iter().flat_map(|(p, q)| [p.x, p.y, q.x, q.y]).collect();
    Ok(Value::from(
        Obj::new()
            .set("walls", faces_obj(&walls))
            .set("floors", faces_obj(&floor_faces))
            .set("roof", faces_obj(&roof))
            .set("eaves", Value::Nums(flat_of(&eaves)))
            .set("lines", Value::Nums(lines_flat))
            .set("fellBack", if fell_back { 1.0 } else { 0.0 }),
    ))
}

/// limitsRing(outline, reach): the outline moved in by the reach, its corners as roofOutline gives them.
fn limits_ring(input: &Value) -> Result<Value, String> {
    let outline = outline_clean(&points(input.at(0))?);
    let reach = *nums(input.at(1))?.first().ok_or_else(|| to_typescript("the reach is a number"))?;
    let moved = offset_polyline(&outline.iter().map(|&p| to_railing(p)).collect::<Vec<_>>(), true, -reach).map(|v| v.into_iter().map(from_railing).collect::<Vec<Pt>>()).unwrap_or(outline);
    Ok(Value::Nums(flat_of(&moved)))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            // 2201 floorLevels(base, height, floors, slab)
            let p = floats(input.at(0))?;
            if p.len() != 4 {
                return Err("base, height, floors and slab are four numbers".into());
            }
            match floor_levels(p[0], p[1], p[2], p[3]) {
                Some(levels) => {
                    let mut out = Vec::with_capacity(1 + levels.len());
                    out.push(1.0);
                    out.extend_from_slice(&levels);
                    Ok(Value::Nums(out))
                }
                None => Ok(Value::Nums(vec![0.0])),
            }
        }
        // massing(section, numbers, outline): the whole massing, or null
        2 => massing(input),
        // limitsRing(outline, reach)
        3 => limits_ring(input),
        _ => Err(format!("no operation 22{:02}", own)),
    }
}
