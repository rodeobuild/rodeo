//! @rodeo.build/geom in Rust: each module ports one of ../src's modules step for step (packages/RUST.md), so it gives
//! the TypeScript's values exactly. Built to WebAssembly as ../geom.wasm.
//!
//! Operations: op / 100 names the module, op % 100 its own operation (each module's `call` lists them).
//! Module 0 is sectionCut (the section cuts of meshes), module 1 geom (the polyline and ring maths), module 2 cutting
//! (the cutting, trimming and joining of paths), module 3 boundaryGraph (the planar graph of outlines and its faces),
//! module 4 loftShapes (the caps and faces of lofts), module 5 solidOps (the welding of solids' corners), module 6 powerPackShapes (the open ends and caps of meshes so far), module 7 analysisShapes (the closest things, crossings and bends the analysis tool reads), module 9 chainExtrudeShapes and surfaceArrayShapes (the Chain Extrude solid, its sections, rib triangles and lifted faces at ops 904 to 906, and the base and layout of an array), module 14 snapCore (the object-snap edge query, op 1400, and the held edge grid, ops 1401 to 1404), module 90 trimPlan (the Trim tool's hover plan, op 9001), module 15 surfaceBooleans (the union, intersection and difference of outlines, ops 1500 to 1502).
//! module 4 loftShapes (the caps and faces of lofts), module 5 solidOps (the welding of solids' corners), module 6 powerPackShapes (the open ends and caps of meshes so far), module 7 analysisShapes (the closest things, crossings and bends the analysis tool reads), module 9 chainExtrudeShapes and surfaceArrayShapes (the Chain Extrude solid, the base and layout of an array), module 14 snapCore (the object-snap edge query, op 1400, and the held edge grid, ops 1401 to 1404), module 60 snapGrid, module 80 hatchLines (the redraw's visible hatch lines, op 8000, and the Hatch tool's clipped cut, op 8001), module 81 hatchLines' tile cells (op 8100), module 20 lispCurves (the CAD plug-in LISP curve maths, ops 2000 to 2010), module 21 unseenParts (Make 2D, op 2101), module 22 the panorama's unroll (op 2201, panorama.rs), module 23 the camera paths (ops 2301 to 2313, anim_path.rs), module 24 the calculators' maths (ops 2401 to 2407, calculator_maths.rs), module 25 the dimension layout and measurements (ops 2501 to 2511, dimension_layout.rs), module 26 the 2D tools' pointer hit tests (ops 2601 and 2602, tool_hits.rs).
//! module 27 the engineering calculators (op 2701 the simple beam solve, ops 2702 and 2703 the polygon and ellipse sections, engineering.rs).
//! module 29 the conductor sizing calculator (ops 2901 to 2903: kAt, solveConductor, approxAwgNumber, conductor.rs).
//! module 33 the align and distribute maths (ops 3301 alignAxis, 3302 distributeAxis, align_distribute.rs).
//! module 72 the joined holes of an outline (op 7200 joinHoles, join_holes.rs; surface_booleans.rs shares its bridging).
//! module 34 the Scale Objects maths (op 3401 scaleAbout, 3402 distanceFactor, scale_objects.rs).
//! module 35 the revision cloud outline (op 3501 cloudOutline, cloud.rs).
//! module 36 the freehand stroke simplification (op 3601 simplifyPath, freehand.rs).
//! module 37 the double line maths (op 3701 foldsBack, op 3702 ringOrder, double_line.rs).
//! module 42 the Radiance HDR scanline encoder (op 4201 encodeScanline, hdr_scanline.rs).
//! module 43 the editor's pointer hit tests (op 4301 planLinesHit, ops 4302 and 4303 boxes against a polygon, hit_tests.rs).
//! module 44 the Hatch editor's preview lines (op 4401 segments, hatch_preview.rs).
//! module 45 the Python script's 3D host answers (op 4501 box3, op 4502 solidVolumeArea, python_solids.rs).
//! module 46 the Python script's 2D offset of a path and its area (op 4601 offset, op 4602 area, script_offset.rs).
//! module 41 the Attribute Mapping tool's 3D maths (ops 4101 frameOf, 4102 coords, 4103 uvOf, 4104 dragChange, 4105 tileFromHit, attrmap3d.rs).
//! module 61 the CAD plug-in LISP selection tests (ops 6101 windowInside, 6102 windowTouches, 6103 polygonEncloses, 6104 polygonCrosses, 6105 fenceHits, lisp_select.rs).
//! module 62 the CAD plug-in LISP point input's TRANS (op 6201 transPoint, lisp_trans.rs).
//! module 63 the CAD plug-in LISP region selection and circumcentre (op 6301 regionFlags, op 6302 circumcentre, lisp_region.rs).
//! module 64 the CAD plug-in guest polyline's bulged vertices (op 6401 bulgedVertices, guest_bulge.rs).

pub mod align;
pub mod analysis;
pub mod anim_path;
pub mod app_maths;
pub mod auto;
pub mod bounds;
pub mod bvh_build;
pub mod boundary;
pub mod chain;
pub mod covered_lines;
pub mod cutting;
pub mod deform;
pub mod extract;
pub mod frame_boxes;
pub mod geom;
pub mod hatch_lines;
pub mod hidden_dashes;
pub mod lisp_curves;
pub mod loft;
pub mod mesh_pick;
pub mod view_index;
pub mod mesh_place;
pub mod mesh_solid;
pub mod model_build;
pub mod render_build;
pub mod pack;
pub mod panorama;
pub mod pack_faces;
pub mod power;
pub mod project;
pub mod section;
pub mod snap;
pub mod surface_booleans;
pub mod beam_hits;
pub mod custom_shape_math;
pub mod snapheld;
pub mod snapgrid;
pub mod solid;
pub mod solids3d;
pub mod surface;
pub mod trim_plan;
pub mod unseen_parts;
pub mod calculator_maths;
pub mod engineering;
pub mod conductor;
pub mod align_distribute;
pub mod leader_align;
pub mod scale_objects;
pub mod cloud;
pub mod freehand;
pub mod double_line;
pub mod dimension_layout;
pub mod tool_hits;
pub mod preview_mesh;
pub mod lisp_commands;
pub mod lisp_select;
pub mod lisp_trans;
pub mod lisp_region;
pub mod guest_bulge;
pub mod solid_tools;
pub mod hdr_scanline;
pub mod attrmap3d;
pub mod hit_tests;
pub mod hatch_preview;
pub mod python_solids;
pub mod script_offset;
pub mod vla_mesh;
pub mod triangle_box;
pub mod outline_points;
pub mod fill_frames;
pub mod hit_shapes;
pub mod route_corners;
pub mod shadow_frame;
pub mod join_holes;

use rodeo_format::Value;

/// The module's operations: op / 100 is the module (section 0, geom 1, cutting 2, boundary 3, loft 4, solid 5, power 6, analysis 7, solids3d 10), op % 100 its own operation.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let own = op % 100;
    match op / 100 {
        0 => section::call(own, input),
        1 => geom::call(own, input),
        2 => cutting::call(own, input),
        3 => boundary::call(own, input),
        4 => loft::call(own, input),
        5 => solid::call(own, input),
        6 => power::call(own, input),
        7 => analysis::call(own, input),
        8 => match own {
            51..=99 => auto::call(own, input),
            _ => extract::call(own, input),
        },
        9 => match own {
            1..=6 => chain::call(own, input),
            _ => surface::call(own, input),
        },
        10 => solids3d::call(own, input),
        14 => match own {
            0 => snap::edge_snap(&input),
            1..=10 => snapheld::call(own, &input),
            _ => Err(format!("no operation {op}")),
        },
        31 => pack_faces::call(own, input),
        13 => match own {
            3..=5 => align::call(own, input),
            6..=10 => project::call(own, input),
            _ => deform::call(own, input),
        },
        11 | 12 => app_maths::call(op, input),
        15 => surface_booleans::call(own, input),
        16 => beam_hits::call(own, input),
        17 => custom_shape_math::call(own, input),
        18 => hidden_dashes::call(own, input),
        19 => covered_lines::call(own, input),
        20 => lisp_curves::call(own, input),
        21 => unseen_parts::call(own, &input),
        22 => panorama::call(own, input),
        23 => anim_path::call(own, &input),
        24 => calculator_maths::call(own, &input),
        25 => dimension_layout::call(own, input),
        26 => tool_hits::call(own, input),
        27 => engineering::call(own, &input),
        29 => conductor::call(own, &input),
        33 => align_distribute::call(own, &input),
        34 => scale_objects::call(own, &input),
        35 => cloud::call(own, &input),
        36 => freehand::call(own, &input),
        37 => double_line::call(own, &input),
        28 => lisp_commands::call(own, input),
        40 => mesh_pick::call(own, input),
        41 => attrmap3d::call(own, &input),
        42 => hdr_scanline::call(own, &input),
        43 => hit_tests::call(own, input),
        44 => hatch_preview::call(own, input),
        45 => python_solids::call(own, input),
        46 => script_offset::call(own, input),
        65 => vla_mesh::call(own, input),
        66 => triangle_box::call(own, input),
        67 => outline_points::call(own, input),
        68 => fill_frames::call(own, &input),
        69 => hit_shapes::call(own, &input),
        70 => route_corners::call(own, &input),
        71 => shadow_frame::call(own, &input),
        72 => join_holes::call(own, input),
        85 => model_build::call(own, input),
        86 => render_build::call(own, input),
        95 => bvh_build::call(own, input),
        50 => bounds::call(own, input),
        30 => match own {
            2 => mesh_place::call(own, input),
            3..=9 => solid_tools::call(own, input),
            _ => frame_boxes::call(own, input),
        },
        60 => snapgrid::call(own, input),
        90 => trim_plan::call(own, input),
        61 => lisp_select::call(own, &input),
        62 => lisp_trans::call(own, &input),
        63 => lisp_region::call(own, &input),
        64 => guest_bulge::call(own, &input),
        73 => preview_mesh::call(own, input),
        80 => hatch_lines::call(own, input),
        81 => hatch_lines::call_tiles(own, input),
        _ => Err(format!("no operation {op}")),
    }
}

/// The fast lane (rodeo_format::wasm::fast_call, 2026-12-21): the operations whose input and answer are a few numbers,
/// run on the numbers as they are (no message, no Value). The same op numbers as `call`, the same answers to the bit;
/// false for an op with no fast form, which the TypeScript then reads through its general call or its own body.
pub fn fast(op: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match op / 100 {
        23 => anim_path::fast(op % 100, input, out),
        17 => custom_shape_math::fast(op % 100, input, out),
        13 => deform::fast(op % 100, input, out),
        35 => cloud::fast(op % 100, input, out),
        33 => align_distribute::fast(op % 100, input, out),
        27 => engineering::fast(op % 100, input, out),
        29 => conductor::fast(op % 100, input, out),
        67 => outline_points::fast(op % 100, input, out),
        25 => dimension_layout::fast(op % 100, input, out),
        34 => scale_objects::fast(op % 100, input, out),
        43 => hit_tests::fast(op % 100, input, out),
        24 => calculator_maths::fast(op % 100, input, out),
        28 => lisp_commands::fast(op % 100, input, out),
        62 => lisp_trans::fast(op % 100, input, out),
        41 => attrmap3d::fast(op % 100, input, out),
        71 => shadow_frame::fast(op % 100, input, out),
        72 => join_holes::fast(op % 100, input, out),
        64 => guest_bulge::fast(op % 100, input, out),
        // bboxOfPoints (geom.rs, op 107: module 1)
        _ if op == 107 => geom::fast(7, input, out),
        // the edges' midpoints (app_maths.rs, op 1102), the rectangle and arc reshape (ops 1105 and 1106; the TypeScript calls them by full op number)
        _ if op == 1102 || op == 1105 || op == 1106 => app_maths::fast(op, input, out),
        _ => false,
    }
}

rodeo_format::exports!(call, fast);
