//! @rodeo.build/site in Rust: each module ports one of ../src's modules step for step (packages/RUST.md), so it gives
//! the TypeScript's values exactly. Built to WebAssembly as ../site.wasm.
//!
//! Operations: op / 100 names the module, op % 100 its own operation (each module's `call` lists them). Module 0 is
//! siteModelShapes (the site surface: triangulation, surfaces, heights, contours; ops 1 to 99), module 1 siteGrading
//! (the grading of pads and slopes; ops 101 to 199), module 2 terrain (the terrarium tiles and their grids and
//! contours; ops 201 to 299), module 3 clip (the clipping of site features; ops 301 to 399), module 4 the rest
//! (sitePathShapes ops 401 to 449, gradeShapes ops 451 to 499), module 5 ground3d's earcut, treeSpots and treeParts
//! and shapes' offsetLine (ops 501 to 599), module 6 landmarkShapes' faces and areas (ops 601 to 699), module 24 the
//! studies' sun curves (sunCurves, op 2401) and the Sun Chart's sky sweep (sunSweep, op 2402), module 25 the Soil
//! Profile's boundaries (soilBoundaries' boundaries, op 2501), module 26 the Moon Path's nights, the sun's track and the
//! moon's sky at instants (moonTrack.ts, ops 2601 to 2603), module 28 the whole terrain chain (siteModelShapes'
//! terrainChain, op 2801: the source, its crop, the edits and the outlines, one call), module 50 the redraw
//! assembly of a site model (site_model_parts.rs: ops 5001 to 5006, the
//! contour plan, the plan's bands, the 3D parts, the stripes, the figures and the contour lines), module 44 the surface's
//! reads for the tools (surface_pick.rs: flowArrows op 4401, labelsAlong op 4402, surfaceElement op 4403), module 52 the
//! import's ground (site_context.rs: the faces of a batch laid on the surface, op 5201, and keyhole, op 5202).
//! Module 53 the aligned modifiers' heights and the surface's border rings (aligned_border.rs: ops 5301, 5302).
//! Module 54 the geometry of an OpenStreetMap import (site_import.rs: polygonCentroid op 5401, stitchRings 5402,
//! ringsWithHoles 5403).

pub mod clip;
pub mod daylight;
pub mod draw_kit;
pub mod curb_shapes;
pub mod earcut;
pub mod fence_shapes;
pub mod geo_shapes;
pub mod grade_shapes;
pub mod grading;
pub mod held_ground;
pub mod ground_shapes;
pub mod hedgerow_shapes;
pub mod irrigation_shapes;
pub mod landmark;
pub mod moon_path;
pub mod parking_shapes;
pub mod note_layout;
pub mod station_shapes;
pub mod note_shapes;
pub mod parking_spaces;
pub mod plan_shapes;
pub mod site_plan;
pub mod paving_shapes;
pub mod path_plan;
pub mod path_shapes;
pub mod polyline;
pub mod retaining_shapes;
pub mod road_shapes;
pub mod sea_outline;
pub mod shadow_grid;
pub mod soil_triangle;
pub mod ground_study;
pub mod site_model;
pub mod site_model_parts;
pub mod soil_profile;
pub mod sun_curves;
pub mod tide_series;
pub mod shadow_plan;
pub mod sun_chart;
pub mod sun_path;
pub mod moon_cycle;
pub mod moon_year;
pub mod soil_column;
pub mod stake_shapes;
pub mod terrain;
pub mod terrain_chain;
pub mod tree_shapes;
pub mod vegetation_shapes;
pub mod wind_rose;
pub mod climate_chart;
pub mod ground_block;
pub mod ground_hatch;
pub mod daylight_frame;
pub mod moon_calendar;
pub mod moon_dome;
pub mod section_frame;
pub mod sun_section;
pub mod tide_label;
pub mod tide_shore;
pub mod tide_extremes;
pub mod section_line;
pub mod surface_pick;
pub mod ground_cache;
pub mod site_context;
pub mod aligned_border;
pub mod grade_limits;
pub mod site_import;

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// The module's operations: op / 100 is the module, op % 100 its own operation.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let own = op % 100;
    match op / 100 {
        0 => site_model::call(own, &input),
        1 if own == 12 => grade_limits::call(&input),
        1 if own >= 7 => section_line::call(own, &input),
        1 => grading::call(own, &input),
        2 => terrain::call(own, &input),
        3 => clip::call(own, &input),
        4 if own >= 50 => grade_shapes::call(own - 50, &input),
        4 => path_shapes::call(own, &input),
        5 => ground_shapes::call(own, &input),
        6 => landmark::call(own, &input),
        7 => fence_shapes::call(own, &input),
        8 => curb_shapes::call(own, &input),
        9 => road_shapes::call(own, &input),
        10 => hedgerow_shapes::call(own, &input),
        11 => irrigation_shapes::call(own, &input),
        12 => parking_shapes::call(own, &input),
        13 => vegetation_shapes::call(own, &input),
        14 => tree_shapes::call(own, &input),
        15 => paving_shapes::call(own, &input),
        16 => note_shapes::call(own, &input),
        17 => plan_shapes::call(own, &input),
        18 => site_plan::call(own, &input),
        19 => retaining_shapes::call(own, &input),
        20 => geo_shapes::call(own, &input),
        21 => stake_shapes::call(own, &input),
        22 => note_layout::call(own, &input),
        23 => station_shapes::call(own, &input),
        24 => sun_curves::call(own, &input),
        25 => soil_profile::call(own, &input),
        26 => moon_path::call(own, &input),
        27 if own == 3 => shadow_grid::call(&input),
        27 if own == 4 || own == 5 => ground_study::call(own, &input),
        27 if own == 6 || own == 7 => tide_series::call(own, &input),
        27 if own == 8 => sea_outline::call(&input),
        27 => daylight::call(own, &input),
        28 => terrain_chain::call(own, &input),
        29 if own == 3 => grade_limits::held(&input),
        29 if own == 4 => section_line::held_profile(&input),
        29 => held_ground::call(own, &input),
        30 => draw_kit::call(own, &input),
        50 => site_model_parts::call(own, &input),
        31 => wind_rose::call(own, &input),
        32 => climate_chart::call(own, &input),
        33 => ground_block::call(own, &input),
        34 => soil_triangle::call(own, &input),
        35 => daylight_frame::call(own, &input),
        36 => moon_calendar::call(own, &input),
        37 => moon_dome::call(own, &input),
        38 => section_frame::call(own, &input),
        39 => sun_section::call(own, &input),
        40 => ground_hatch::call(own, &input),
        41 => tide_label::call(own, &input),
        42 => tide_shore::call(own, &input),
        43 => tide_extremes::call(own, &input),
        44 => surface_pick::call(own, &input),
        45 => shadow_plan::call(own, &input),
        46 => sun_chart::call(own, &input),
        47 => sun_path::call(own, &input),
        48 => moon_cycle::call(own, &input),
        49 => moon_year::call(own, &input),
        51 => soil_column::call(own, &input),
        52 => site_context::call(own, &input),
        53 => aligned_border::call(own, &input),
        54 => site_import::call(own, &input),
        _ => Err(format!("no operation {op}")),
    }
}

/// The fast lane (format 2026-12-21): the number-only operations, the same as `call`'s, with no Value made. Each module's
/// `fast` gives the same answer to the bit as its general operation, or false for a shape it leaves to the TypeScript.
pub fn fast(op: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match op {
        2007..=2009 | 2014..=2016 => geo_shapes::fast(op, input, out),
        458 => grade_shapes::fast(8, input, out),
        // the flat-number studies: the same function as the general op, on the input's numbers as the general call's Value
        4201 => via(tide_shore::call(1, &Value::Arr(input.iter().map(|&x| Value::Num(x)).collect())), out),
        4301 => {
            if input.len() % 3 != 0 {
                return false;
            }
            let n = input.len() / 3;
            let parts = vec![Value::F64s(input[..n].to_vec()), Value::F64s(input[n..2 * n].to_vec()), Value::F64s(input[2 * n..].to_vec())];
            via(tide_extremes::call(1, &Value::Arr(parts)), out)
        }
        4501 => via(shadow_plan::call(1, &Value::Arr(vec![Value::F64s(input.to_vec())])), out),
        4801 => moon_cycle::frame_into(input, out).is_ok(),
        5101 => soil_column::fast(input, out),
        4901 => moon_year::fast(input, out),
        4701 => sun_path::fast(input, out),
        4601 => sun_chart::fast(input, out),
        3201 => climate_chart::fast(input, out),
        // the draw kit: numbers in (the general call's list of numbers), numbers out
        3001 | 3002 | 3005 | 3006 => via(draw_kit::call((op % 100) as u32, &Value::Arr(input.iter().map(|&x| Value::Num(x)).collect())), out),
        3003 => draw_kit::point_box_fast(input, out),
        _ => false,
    }
}

/// A general call's answer as the fast lane's numbers (false when it was a hand-off or not a list of numbers).
fn via(answer: Result<Value, String>, out: &mut Vec<f64>) -> bool {
    match answer {
        Ok(Value::F64s(v)) | Ok(Value::Nums(v)) => {
            out.extend_from_slice(&v);
            true
        }
        _ => false,
    }
}

/// A flat Float64Array of points in threes (x, y, z), as the TypeScript passes a Pt3 list. A point that is not finite
/// is handed back to the TypeScript (the surface maths there is the reference for those).
pub(crate) fn points3(v: &Value) -> Result<Vec<[f64; 3]>, String> {
    let f = match v {
        Value::F64s(f) => f,
        _ => return Err("the points must be a Float64Array".into()),
    };
    if f.len() % 3 != 0 {
        return Err("the points come in threes".into());
    }
    let out: Vec<[f64; 3]> = f.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect();
    if out.iter().any(|p| !p.iter().all(|v| v.is_finite())) {
        return Err(to_typescript("a site point is not finite"));
    }
    Ok(out)
}

/// A flat Float64Array of points in pairs (x, y), as the TypeScript passes a Pt list. Not finite: handed back.
pub(crate) fn points2(v: &Value) -> Result<Vec<[f64; 2]>, String> {
    let f = match v {
        Value::F64s(f) => f,
        _ => return Err("the points must be a Float64Array".into()),
    };
    if f.len() % 2 != 0 {
        return Err("the points come in pairs".into());
    }
    let out: Vec<[f64; 2]> = f.chunks_exact(2).map(|c| [c[0], c[1]]).collect();
    if out.iter().any(|p| !p.iter().all(|v| v.is_finite())) {
        return Err(to_typescript("a site point is not finite"));
    }
    Ok(out)
}

/// A plain number list (a number[], which crosses packed as Value::Nums) read as the triangle indices of a surface.
pub(crate) fn indices(v: &Value, points: usize) -> Result<Vec<usize>, String> {
    let nums = v.nums().ok_or("the triangles must be a number list")?;
    if nums.len() % 3 != 0 {
        return Err(to_typescript("the triangles come in threes"));
    }
    let mut out = Vec::with_capacity(nums.len());
    for x in nums {
        if !(x >= 0.0 && x.fract() == 0.0 && (x as usize) < points) {
            return Err(to_typescript("a triangle index is not a point"));
        }
        out.push(x as usize);
    }
    Ok(out)
}

rodeo_format::exports!(call, fast);
