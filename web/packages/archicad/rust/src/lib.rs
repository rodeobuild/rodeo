//! @rodeo.build/archicad in Rust: the attribute, classification, property and Model View Options decoders
//! (../src/attributes.ts, classifications.ts, properties.ts, modelViewOptions.ts, renovation.ts) and the GDL parameter
//! list they read (gdl_params.rs, from libparts.ts), step for step, so they give the TypeScript's values to the bit.
//! Built to WebAssembly as ../archicad.wasm (`npx tsx scripts/rust.ts build archicad`).

pub mod attributes;
pub mod classifications;
pub mod construction;
pub mod construction_openings;
pub mod construction_shells;
pub mod drafting;
pub mod pictures;
pub mod drawing_pictures;
pub mod placed_drawings;
pub mod image_colors;
pub mod line_types;
pub mod gdl_params;
pub mod geometry;
pub mod libparts;
pub mod libparts_read;
pub mod mesh_cache;
pub mod model_view_options;
pub mod objects;
pub mod pln;
pub mod properties;
pub mod renovation;
pub mod structure;
pub mod structure_curtain;
pub mod structure_railings;
pub mod structure_read;
pub mod structure_stairs;
pub mod junctions;
pub mod gdl;
pub mod gdl_host;
pub mod gdl_parts;
pub mod host_read;
pub mod run_of;
pub mod schedules;
pub mod bodies;
pub mod flat;
pub mod building_geom;
pub mod building_keys;
pub mod building_notes;
pub mod model_palette;
pub mod building_walls;
pub mod wall_joints;
pub mod building_cut;
pub mod building_setup;
pub mod building_draft;
pub mod building_objects;
pub mod building_doors;
pub mod building_placed;
pub mod building_drafting;
pub mod building_slabs;
pub mod slab_edges;
pub mod building_openings;
pub mod building_solid;
pub mod solid_operations;
pub mod building_hatch;
pub mod building_frame;
pub mod component_globals;
pub mod host_inputs;
pub mod stair_parts;
pub mod railing_globals;
pub mod railing_parts;
pub mod pard;
pub mod jsx;
pub mod jsx_case;

use objects::Objects;
use rodeo_format::Value;

/// An optional count from the TypeScript: a finite number, or null for Infinity (no limit).
fn limit_of(v: &Value) -> Option<i64> {
    v.as_f64().filter(|x| x.is_finite()).map(|x| x as i64)
}

/// The container's operations (pln.ts and objects.ts, see pln.rs and objects.rs): 10 objectsInFile([file, wanted or null]);
/// 11 gatherGroup([group bytes, wanted or null]) (expand plus gather of one group); 12 qlzDecompress([bytes, at, limit]);
/// 13 expandGroup([bytes, at]); 14 allocationPayload([bytes, at, limit]); 15 blocksIn([bytes, from]);
/// 16 decodePln([preview payloads, meta payloads, Project Info payloads]); probes: 20 qlzHeader([bytes, at]);
/// 22 zeroMask([bytes, at, stored, size]); 23 isRof(bytes); 24 isAllocation([bytes, at]); 25 isGroup([bytes, at]);
/// 26 classOf([bytes, at]); 27 allocation([bytes, at]); 28 groupBytes([bytes, at]).
fn container(op: u32, input: &Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    let at = input.at(1).as_f64().unwrap_or(f64::NAN) as i64;
    Ok(match op {
        10 => {
            let wanted = objects::wanted_of(input.at(1));
            objects::objects_in_file(bytes, wanted.as_ref())?.into_value()
        }
        11 => {
            let wanted = objects::wanted_of(input.at(1));
            let mut into = objects::Gathered::new();
            let expanded = pln::expand_group(bytes, 0)?;
            objects::gather(&expanded, 0, wanted.as_ref(), &mut into)?;
            into.into_value()
        }
        12 => Value::Bytes(pln::qlz_decompress(bytes, at, limit_of(input.at(2)))?),
        13 => Value::Bytes(pln::expand_group(bytes, at)?),
        14 => match pln::allocation_payload(bytes, at, limit_of(input.at(2)))? {
            Some(v) => Value::Bytes(v),
            None => Value::Null,
        },
        15 => {
            let mut o = input.at(1).as_f64().unwrap_or(f64::NAN) as i64;
            let mut out = Vec::new();
            while let Some(blk) = pln::next_block(bytes, &mut o) {
                out.push(Value::Nums(vec![blk.at as f64, blk.bytes as f64, blk.tag as f64, if blk.group { 1.0 } else { 0.0 }]));
            }
            Value::Arr(out)
        }
        16 => {
            let list = |i: usize| -> Vec<&[u8]> { input.at(i).as_arr().unwrap_or(&[]).iter().map(|v| v.as_bytes().unwrap_or(&[])).collect() };
            pln::decode_pln(&list(0), &list(1), &list(2))
        }
        20 => {
            let h = pln::qlz_header(bytes, at);
            Value::Obj(vec![
                ("csize".into(), Value::Num(h.csize as f64)),
                ("dsize".into(), Value::Num(h.dsize as f64)),
                ("hlen".into(), Value::Num(h.hlen as f64)),
                ("packed".into(), Value::Bool(h.packed)),
                ("level".into(), Value::Num(h.level as f64)),
            ])
        }
        22 => Value::Bytes(pln::zero_mask(bytes, at, input.at(2).as_f64().unwrap_or(f64::NAN) as i64, input.at(3).as_f64().unwrap_or(f64::NAN) as i64)?),
        23 => Value::Bool(pln::is_rof(bytes)),
        24 => Value::Bool(pln::is_allocation(bytes, at)),
        25 => Value::Bool(pln::is_group(bytes, at)),
        26 => match pln::class_of(bytes, at) {
            Some(g) => Value::Str(objects::hex_of(&g)),
            None => Value::Str(String::new()),
        },
        27 => {
            let (bytes_of, tag) = pln::allocation(bytes, at);
            Value::Nums(vec![bytes_of as f64, tag as f64])
        }
        28 => Value::Num(pln::group_bytes(bytes, at) as f64),
        _ => return Err(format!("no container operation {op}")),
    })
}

/// The module's operations, for @rodeo.build/format's wasm.ts. The object-taking ones are given the Map of class →
/// [guid, payload] pairs of the classes they read (the TypeScript sends only those):
///   0 readAttributes(objects)           2 readClassifications(objects)    3 readProperties(objects)
///   4 readModelViewOptions(objects)     6 readRenovationFilters(objects)  7 setMembers(objects)
/// and those given bytes:
///   1 segmentProfileParts(bytes)        5 readCombination(bytes)
///   8 nameOf([bytes, from, max])        9 readGdlParamsAt([bytes, B, layout]) (layout 21 or 25)
///  10 objectsInFile([file, wanted]) (pln.rs, objects.rs)
///  40 readGeometry(objects) (the view and VirtSy classes)
/// Probes for the checks (objects.ts's readers): 100 hex([bytes, o, n]) … 107 Cursor([bytes, [[kind, n]…]]).
/// pln.ts's container: 11 to 16, 20 and 22 to 28 (container() above). meshCache.ts's: 120 to 125 (mesh_cache.rs).
/// geometry.ts's: 41 readDrawing([id, bytes, viewKinds]), 42 fillContours([bytes, k]), 130 findImage([bytes]),
/// 131 readRoles([bytes]), 132 arcEdge([x1, y1, x2, y2, angle]), 133 readPlacement([bytes, imageEnd, rolesAt, ac25]).
/// construction.ts's first half (construction.rs): 140 readWall … 159 frameCurtain21 (its probe list is in construction::probe).
/// construction.ts's second half (construction_shells.rs, construction_openings.rs): 30 readConstruction(objects), probe-only
/// (the TypeScript stays the reader: on the largest public project the module was not faster); 160 to 173 its per-element
/// helpers (construction_openings::probe).
/// structure.ts's (structure.rs, structure_curtain.rs, structure_stairs.rs, structure_railings.rs, structure_read.rs):
/// 50 readStructure(objects) and 51 readJunctions(objects) (junctions.rs), probe-only (not faster than the TypeScript);
/// 180 its beams and columns, 181 its curtain walls, 182 to 202 the stairs, railings and their helpers.
/// libparts.ts's (libparts.rs, libparts_read.rs): 60 readLibParts(objects), 61 readLibraryFiles, 62 readLibraryFolders,
/// 63 readLibraryHeaders, 64 readGsm(bytes), 65 gsmScript, probe-only (not faster); probes 220 to 223.
/// drafting.ts's (drafting.rs): 70 readDrafting(objects); probes 240 frameOf(bytes), 241 linksOf(bytes). drawingPictures.ts's
/// (drawing_pictures.rs): 71 readDrawingPictures(objects) over its own readPlacedDrawings, probe-only. lineTypes.ts and
/// symbolLines.ts (line_types.rs): probes 242 to 246; imageColors.ts (image_colors.rs): probes 247 and 248.
/// gdl's lexer and parser (gdl/, from ../src/gdl/lexer.ts and parser.ts; the script's text is the input): 300 lex(text),
/// 301 parse(text), not routed yet (the interpreter will take the Program directly). 320 the interpreter's run (interp.rs,
/// with the 2D and 3D commands of prims2d.rs, prims3d.rs, prisms.rs, sweeps.rs, binary.rs); 321 contours, 322 signedArea and
/// 323 triangulate (polygon.rs, the polygon helpers); 324 signedVolume (prisms.rs); 325 brepFaces (primitives.rs); 326 and 327 the
/// 3DBN reader (binary.rs). 432 archicadSetup's state (building_setup.rs, host_inputs.rs routes it); 433 its helper script.
/// 336 the walls stage and the stages after it (slabs, openings, roofs, meshes, morphs, shells) on the read's values (building_walls.rs,
/// chain_probe; archicadSlabs, archicadOpenings, archicadRoofs, archicadMeshesMorphs in building.ts).
/// 461 archicadWalls on the construction read's walls (building_walls.rs); 462 the whole file's walls, the bytes read by the
/// crate's readers (`wanted`: the class texts to gather, as readArchicad's readObjects takes them); 463 the same cut short
/// after stage k, for the phase timing (archicadBuildingPhasesWasm.check.ts). 466 archicadSlabEdges (slab_edges.rs, probe-only).
/// 337 one of the frame stages (building_frame.rs: "beams" = archicadBeamsColumns, "stairs" = archicadStairsRailings, "curtain"
/// = archicadCurtainWalls) over the structure read's values; the chains 336 and 462 run them after the roofs, meshes and morphs.
/// 434 archicadObjects' plan marks (building_objects.rs: `mode` "grid" gridMarkerShapes, "section" sectionMarkShapes), probe-only.
/// 435 partRuns([file, wanted]): the placed parts' runs over the file's own read, as op 480 gives them from the TypeScript's
/// hostRead, files and recordOf (host_read.rs; the check is src/archicadPartRunsWasm.check.ts).
/// 436 runOfParts, 437 runKeys, 438 gdlProperties, 439 bodiesOf: building.ts's runOf (with its cache and keys), partBodiesOf's
/// 1 km filter and gdlProperty over the file's own read or made-up values (run_of.rs; src/archicadRunOfWasm.check.ts).
/// 338 the doors and windows in walls (building_doors.rs, archicadDoorsWindows): the file's bytes and wanted classes in, the chain of operation 462 and then the stage, answering { objects, drawing, openings, boxed, state } (src/archicadDoorsWindowsWasm.check.ts).
/// 341 the same, then the placed objects and lamps (building_placed.rs, archicadPlacedObjects; src/archicadPlacedObjectsWasm.check.ts).
/// 340 the same, then the skylights (building_doors.rs skylight_openings) on the same setup, their openings after the doors' (archicadSkylightsStage; src/archicadDoorsWindowsWasm.check.ts).
/// 350 operation 462's chain, then the drafting's lines, arcs, polylines and splines and then its fills, texts, dimensions, level dimensions
/// and hotspots (building_drafting.rs, archicadDrafting's first parts: draftingLines, draftingMarks): the views and the plan's drawing, each
/// item with its drawing order, and the setup's state; `drafting` sends the drafting in place of the file's, and `imageFills` the palette
/// colour of each image picture's average colour as `[{ key, fill }]` (src/archicadDraftingLoopsWasm.check.ts).
/// Every operation's answer, with each body in it flat (flat.rs): `faces` (one list a face) becomes `xyz` and `starts`.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    call_ops(op, input).map(flat::bodies)
}

fn call_ops(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => attributes::read_attributes(&Objects::from_value(&input)?),
        1 => attributes::segment_profile_parts_value(input.as_bytes().unwrap_or(&[])),
        2 => classifications::read_classifications_value(&Objects::from_value(&input)?),
        3 => properties::read_properties_value(&Objects::from_value(&input)?),
        4 => model_view_options::read_model_view_options_value(&Objects::from_value(&input)?),
        5 => model_view_options::read_combination_value(input.as_bytes().unwrap_or(&[])),
        6 => renovation::read_renovation_filters_value(&Objects::from_value(&input)?),
        7 => renovation::set_members_value(&Objects::from_value(&input)?),
        8 => {
            let from = input.at(1).as_f64().unwrap_or(f64::NAN);
            let max = input.at(2).as_f64().unwrap_or(f64::NAN);
            Ok(match renovation::name_of(input.at(0).as_bytes().unwrap_or(&[]), from, max) {
                Some(s) => Value::Str(s),
                None => Value::Null,
            })
        }
        9 => {
            let layout = if input.at(2).as_f64() == Some(21.0) { gdl_params::LAYOUT_21 } else { gdl_params::LAYOUT_25 };
            let b = input.at(1).as_f64().unwrap_or(f64::NAN) as i64;
            gdl_params::read_gdl_params_at(input.at(0).as_bytes().unwrap_or(&[]), b, layout)
        }
        40 => geometry::read_geometry_value(&Objects::from_value(&input)?),
        41 => geometry::read_drawing_value(&input),
        42 => geometry::fill_contours_value(&input),
        43 => renovation::probe(&input),
        100..=107 => objects::probe(op, &input),
        10..=16 | 20 | 22..=28 => container(op, &input),
        120..=125 => mesh_cache::probe(op, &input),
        130..=133 => geometry::probe(op, &input),
        30 => construction_openings::read_construction_value(&Objects::from_value(&input)?),
        140..=159 => construction::probe(op, &input),
        160..=179 => construction_openings::probe(op, &input),
        180 => structure::probe(op, &input),
        181 => structure_curtain::probe(op, &input),
        50 => structure_read::read_structure_value(&Objects::from_value(&input)?),
        51 => Ok(junctions::read_junctions(&Objects::from_value(&input)?)),
        182..=200 | 202 => structure_read::probe(op, &input),
        60..=65 | 220..=223 => libparts_read::call(op, &input),
        70 => drafting::read_drafting_value(&Objects::from_value(&input)?),
        71 => Ok(drawing_pictures::read_drawing_pictures_value(&Objects::from_value(&input)?)),
        240..=241 => drafting::probe(op, &input),
        242..=246 => line_types::probe(op, &input),
        247..=248 => image_colors::probe(op, &input),
        300..=312 | 320..=335 => gdl::probe(op, &input),
        338 => building_doors::probe(&input),
        340 => building_doors::skylights_probe(&input),
        341 => building_doors::placed_probe(&input),
        350 => building_drafting::probe(&input),
        336 => building_walls::chain_probe(&input),
        337 => building_frame::probe(&input),
        339 => jsx::lower_probe(&input),
        342 => jsx::upper_probe(&input),
        434 => building_objects::probe(&input),
        435 => host_read::probe(&input),
        436..=439 => run_of::call(op, &input),
        464 => building_walls::whole_from_file(input),
        // the second pass of 464 when it answers pictureFiles: the decoded pictures in, the run it kept finished (building_walls.rs)
        465 => building_walls::finish_pictures(input),
        400..=499 => host_inputs::call(op, &input),
        500 => building_keys::open_run_key(&input),
        501 => building_keys::object_run_key(&input),
        502 => image_colors::image_fill_keys(&input),
        503 => image_colors::texture_keys(&input),
        504 => model_palette::palette_table(&input),
        505 => building_notes::notes(&input),
        // the Solid Element Operations read (solid_operations.rs; archicadSolidOperationsWasm.check.ts)
        506 => solid_operations::read_value(&input),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

/// A JavaScript string made of UTF-16 units, as a Value: a string when every unit pairs up, else the units as they are.
pub fn text_value(units: &[u16]) -> Value {
    rodeo_format::js::string_from_utf16(units)
}
