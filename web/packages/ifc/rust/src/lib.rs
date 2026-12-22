//! @rodeo.build/ifc in Rust: the pure parts of the reader and the writer's helpers, step for step, so they give the
//! TypeScript's values exactly. Built to WebAssembly as ../ifc.wasm (`npx tsx scripts/rust.ts build ifc`).

pub mod arcarea;
pub mod boundaries;
pub mod curves;
pub mod polygons;
pub mod predefined;
pub mod predefined_data;
pub mod js_text;
pub mod text;
pub mod textures;
pub mod quantities;
pub mod guid;
pub mod vwx_space;
pub mod write;
pub mod write_main;
pub mod write_props;
pub mod write_sets;
pub mod write_space;
pub mod fx;
pub mod props;

use rodeo_format::value::Obj;
use rodeo_format::Value;

/// The converters' result: `{spf, notes}`.
fn text_result(r: Result<(String, Vec<String>), String>) -> Result<Value, String> {
    let (spf, notes) = r?;
    Ok(Value::Obj(
        Obj::new()
            .set("spf", Value::Str(spf))
            .set("notes", Value::Arr(notes.into_iter().map(Value::Str).collect()))
            .0,
    ))
}

fn opt_num(x: Option<f64>) -> Value {
    match x {
        Some(n) => Value::Num(n),
        None => Value::Null,
    }
}

/// A number from a Value; anything that is not a number (undefined included) is NaN, as JavaScript's arithmetic gives.
pub fn num(v: &Value) -> f64 {
    match v {
        Value::Num(x) => *x,
        _ => f64::NAN,
    }
}

/// The numbers of a numeric array Value (a number[], a typed array, or an array of numbers); other items are NaN.
pub fn nums(v: &Value) -> Vec<f64> {
    match v {
        Value::Nums(a) | Value::F64s(a) => a.clone(),
        Value::F32s(a) => a.iter().map(|x| *x as f64).collect(),
        Value::U32s(a) => a.iter().map(|x| *x as f64).collect(),
        Value::I32s(a) => a.iter().map(|x| *x as f64).collect(),
        Value::U16s(a) => a.iter().map(|x| *x as f64).collect(),
        Value::Arr(a) => a.iter().map(num).collect(),
        _ => Vec::new(),
    }
}

/// An array of points (each a numeric array), as the TypeScript's number[][].
pub fn points(v: &Value) -> Vec<Vec<f64>> {
    match v {
        Value::Arr(a) => a.iter().map(nums).collect(),
        _ => Vec::new(),
    }
}

/// The module's operations, for @rodeo.build/format's wasm.ts. Probe operations (the checks call them):
/// 0 measureTriangles(meshes) -> {x, y, z, area, top, perimeter, volume}
/// 1 polygonFaces([points, triangles]) -> [{outer, holes}]
/// 2 exactArea(pieces) -> number | null
/// 3 exactLength(pieces) -> number
/// 4 vectorArea(pieces) -> number[]
/// 5 loopArea(points) -> number
/// 6 runLength(points, closed) -> number
///
/// The writer (100) is called from here and the rest from `call_rest`, each its own function: V8 compiles a function
/// whole the first time it runs, so a first export compiles only the dispatch and the writer, not every probe's code
/// inlined into one function.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        100 => write_main::write_ifc(input),
        // ifcGuidWith(uuid, bytes): [uuid or undefined, 16 random bytes]. A UUID without 32 hex digits takes the bytes, so
        // those must be 16 (any other count, or text that is not a string, is handed to write.ts, which gives the TypeScript's answer)
        101 => {
            let uuid: Option<&str> = match input.at(0) {
                Value::Str(s) => Some(s.as_str()),
                Value::Undefined | Value::Null => None,
                _ => return Err(rodeo_format::wasm::to_typescript("a GlobalId UUID that is not text")),
            };
            let bytes = input.at(1).as_bytes().unwrap_or(&[]);
            let hex_digits = uuid.map_or(0, |u| u.chars().filter(|c| c.is_ascii_hexdigit()).count());
            if hex_digits != 32 && bytes.len() != 16 {
                return Err(rodeo_format::wasm::to_typescript("random bytes that are not 16"));
            }
            Ok(Value::Str(guid::ifc_guid(uuid, bytes)))
        }
        _ => call_rest(op, input),
    }
}

/// Every operation but the writer.
#[inline(never)]
fn call_rest(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => {
            let meshes: Vec<Vec<f64>> = input.as_arr().unwrap_or(&[]).iter().map(nums).collect();
            let m = quantities::measure_triangles(&meshes);
            Ok(Value::Obj(
                Obj::new()
                    .set("x", m.x)
                    .set("y", m.y)
                    .set("z", m.z)
                    .set("area", m.area)
                    .set("top", m.top)
                    .set("perimeter", m.perimeter)
                    .set("volume", m.volume)
                    .0,
            ))
        }
        1 => {
            let pts: Vec<[f64; 3]> = input.at(0).as_arr().unwrap_or(&[]).iter().map(|p| arcarea::p3(&nums(p))).collect();
            let tris: Vec<[usize; 3]> = input
                .at(1)
                .as_arr()
                .unwrap_or(&[])
                .iter()
                .map(|t| {
                    let n = nums(t);
                    [n[0] as usize, n[1] as usize, n[2] as usize]
                })
                .collect();
            let faces = polygons::polygon_faces(&pts, &tris);
            Ok(Value::Arr(
                faces
                    .into_iter()
                    .map(|f| {
                        Value::Obj(
                            Obj::new()
                                .set("outer", Value::Nums(f.outer.iter().map(|i| *i as f64).collect()))
                                .set("holes", Value::Arr(f.holes.iter().map(|h| Value::Nums(h.iter().map(|i| *i as f64).collect())).collect()))
                                .0,
                        )
                    })
                    .collect(),
            ))
        }
        2 => Ok(match arcarea::exact_area(&arcarea::pieces_of(&input)) {
            Some(a) => Value::Num(a),
            None => Value::Null,
        }),
        3 => Ok(Value::Num(arcarea::exact_length(&arcarea::pieces_of(&input)))),
        4 => Ok(Value::Nums(arcarea::vector_area(&arcarea::pieces_of(&input)).to_vec())),
        5 => Ok(Value::Num(boundaries::loop_area(&points(&input)))),
        6 => Ok(Value::Num(boundaries::run_length(&points(input.at(0)), input.at(1).as_bool().unwrap_or(false)))),
        7 => Ok(opt_num(curves::ref_id(&input))),
        8 => Ok(opt_num(curves::number_of(&input))),
        9 => Ok(Value::Nums(curves::apply_frame(&curves::frame_of(input.at(0)), &nums(input.at(1))))),
        10 => {
            let f = curves::compose_frames(&curves::frame_of(input.at(0)), &curves::frame_of(input.at(1)));
            Ok(Value::Obj(Obj::new().set("r", Value::Nums(f.r)).set("t", Value::Nums(f.t)).0))
        }
        11 => Ok(match curves::parse_indexed_segments(input.as_str().unwrap_or("")) {
            Some(segs) => Value::Arr(
                segs.into_iter()
                    .map(|s| {
                        Value::Obj(
                            Obj::new()
                                .set("kind", if s.arc { "arc" } else { "line" })
                                .set("index", Value::Nums(s.index))
                                .0,
                        )
                    })
                    .collect(),
            ),
            None => Value::Null,
        }),
        13 => Ok(match predefined::predefined_slot_of(input.at(0).as_str().unwrap_or(""), input.at(1).as_str().unwrap_or("")) {
            Some(s) => Value::Obj(
                Obj::new()
                    .set("at", s.at as f64)
                    .set("enumeration", s.enumeration)
                    .set("values", Value::Arr(s.values.iter().map(|v| Value::Str(v.to_string())).collect()))
                    .0,
            ),
            None => Value::Undefined,
        }),
        14 => Ok(match predefined::shape_type_of(input.as_str().unwrap_or("")) {
            Some((enumeration, values)) => Value::Obj(
                Obj::new()
                    .set("enumeration", enumeration)
                    .set("values", Value::Arr(values.iter().map(|v| Value::Str(v.to_string())).collect()))
                    .0,
            ),
            None => Value::Undefined,
        }),
        15 => Ok(match textures::binary_bytes(input.as_str().unwrap_or("")) {
            Some(b) => Value::Bytes(b),
            None => Value::Null,
        }),
        16 => {
            let pixels: Vec<Option<&str>> = input.at(3).as_arr().unwrap_or(&[]).iter().map(|v| v.as_str()).collect();
            Ok(match textures::pixel_texture_png(num(input.at(0)), num(input.at(1)), num(input.at(2)), &pixels) {
                Some(b) => Value::Bytes(b),
                None => Value::Null,
            })
        }
        17 => {
            let pairs = points(input.at(0));
            let rows = points(input.at(1));
            Ok(Value::Arr(
                textures::triangle_uvs(&pairs, &rows)
                    .into_iter()
                    .map(|r| match r {
                        Some(v) => Value::Nums(v),
                        None => Value::Null,
                    })
                    .collect(),
            ))
        }
        18 => Ok(Value::Arr(textures::url_names(input.as_str().unwrap_or("")).into_iter().map(Value::Str).collect())),
        19 => {
            let op = textures::TextureOperator {
                origin: nums(input.get("origin")),
                axis1: match input.get("axis1") {
                    Value::Undefined | Value::Null => None,
                    v => Some(nums(v)),
                },
                scale: opt_of(input.get("scale")),
                scale2: opt_of(input.get("scale2")),
            };
            Ok(match textures::texture_transform_of(&op) {
                Some(t) => Value::Obj(transform_obj(&t)),
                None => Value::Null,
            })
        }
        20 => Ok(Value::Bool(textures::is_unit_transform(&transform_of(&input)))),
        21 => Ok(Value::Str(textures::describe_transform(&transform_of(&input)))),
        22 => Ok(Value::Nums(batch_loop_areas(&input))),
        23 => Ok(Value::Nums(batch_run_lengths(&input))),
        24 => Ok(Value::Arr(batch_exact_areas(&input))),
        25 => Ok(Value::Nums(batch_apply_frames(&input))),
        27 => Ok(Value::Arr(batch_arc_throughs(&input))),
        28 => Ok(Value::Nums(batch_apply_frame_runs(&input))),
        30 => text_result(text::ifc_json_to_spf(input.at(0).as_str().unwrap_or(""), input.at(1))),
        31 => text_result(text::ifc_xml_to_spf(input.at(0).as_str().unwrap_or(""), input.at(1))),
        32 => Ok(Value::Str(js_text::step_string(input.as_str().unwrap_or("")))),
        33 => js_text::real_text(num(&input)).map(Value::Str),
        12 => Ok(Value::Arr(
            curves::arc_through(&nums(input.at(0)), &nums(input.at(1)), &nums(input.at(2)))
                .into_iter()
                .map(Value::Nums)
                .collect(),
        )),
        40 => Ok(Value::Num(vwx_space::signed_area(&pairs(&nums(&input))))),
        41 => {
            let n = nums(input.at(0));
            let faces = vwx_space::prism_faces(&pairs(&n), num(input.at(1)), num(input.at(2)));
            Ok(Value::Arr(faces.into_iter().map(Value::Nums).collect()))
        }
        42 => Ok(match vwx_space::volume_span(num(input.at(0)), num(input.at(1))) {
            Some((bottom, top)) => Value::Obj(Obj::new().set("bottom", bottom).set("top", top).0),
            None => Value::Null,
        }),
        43 => Ok(Value::Nums(flat(&vwx_space::clean_ring(&pairs(&nums(&input)))))),
        44 => {
            let u = vwx_space::own_units(input.as_str());
            Ok(Value::Obj(
                Obj::new()
                    .set("area", u.area)
                    .set("volume", u.volume)
                    .set("areaName", u.area_name)
                    .set("volumeName", u.volume_name)
                    .0,
            ))
        }
        45 => {
            let fields = fields_of(input.get("fields"));
            let units = input.get("units").as_str();
            Ok(Value::Num(vwx_space::measured(&fields, input.get("field").as_str().unwrap_or(""), units)))
        }
        46 => {
            let fields = fields_of(input.get("fields"));
            Ok(Value::Str(vwx_space::name_of(&fields)))
        }
        48..=99 => write::probe(op, &input),
        47 => {
            let bytes = input.get("bytes").as_bytes().unwrap_or(&[]).to_vec();
            Ok(Value::Str(guid::ifc_guid(input.get("uuid").as_str(), &bytes)))
        }
        // propertyLines(bytes): the property lines of the file, read in one pass (props.rs)
        102 => props::scan(input.as_bytes().unwrap_or(&[])),
        _ => Err(format!("no operation {op}")),
    }
}

/// Consecutive numbers of a flat list as (x, y) corners.
fn pairs(n: &[f64]) -> Vec<(f64, f64)> {
    n.chunks_exact(2).map(|c| (c[0], c[1])).collect()
}

/// The corners of a list flattened back into numbers.
fn flat(p: &[(f64, f64)]) -> Vec<f64> {
    p.iter().flat_map(|c| [c.0, c.1]).collect()
}

/// A Space's parameters from the probe's `[{name, value, kind}]`.
fn fields_of(v: &Value) -> Vec<vwx_space::Field<'_>> {
    v.as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|f| vwx_space::Field { name: f.get("name").as_str().unwrap_or(""), value: f.get("value"), kind: f.get("kind").as_str() })
        .collect()
}

/// A number a Value holds, or None where it holds none (undefined or null, as `?? ` treats them).
fn opt_of(v: &Value) -> Option<f64> {
    match v {
        Value::Num(x) => Some(*x),
        _ => None,
    }
}

/// A texture transform from its probe object `{centre, rotation, scaleS, scaleT}`.
fn transform_of(v: &Value) -> textures::TextureTransform {
    let c = nums(v.get("centre"));
    textures::TextureTransform {
        centre: [c.first().copied().unwrap_or(f64::NAN), c.get(1).copied().unwrap_or(f64::NAN)],
        rotation: num(v.get("rotation")),
        scale_s: num(v.get("scaleS")),
        scale_t: num(v.get("scaleT")),
    }
}

fn transform_obj(t: &textures::TextureTransform) -> Vec<(rodeo_format::Key, Value)> {
    Obj::new()
        .set("centre", Value::Nums(t.centre.to_vec()))
        .set("rotation", t.rotation)
        .set("scaleS", t.scale_s)
        .set("scaleT", t.scale_t)
        .0
}

/// Op 22, a batch of boundaries::loop_area: input [the points of every loop, flat as x, y, z numbers, and the number
/// of points of each loop]. Each loop's area is what loop_area gives its own points (a missing coordinate is NaN, as
/// in the TypeScript's arithmetic), in the order of the counts.
fn batch_loop_areas(input: &Value) -> Vec<f64> {
    let flat = nums(input.at(0));
    let mut at = 0usize;
    nums(input.at(1))
        .iter()
        .map(|c| {
            let n = *c as usize;
            let pts: Vec<Vec<f64>> = (0..n)
                .map(|i| (0..3).map(|k| flat.get((at + i) * 3 + k).copied().unwrap_or(f64::NAN)).collect())
                .collect();
            at += n;
            boundaries::loop_area(&pts)
        })
        .collect()
}

/// Op 24, a batch of arcarea::exact_area: input [the pieces of every loop, flat as 12 numbers a piece (1 for an arc
/// and 0 for a line, from x y z, to x y z, radius, sweep, normal x y z), and the number of pieces of each loop]. Each
/// loop's area is its exact area (null when it is not one closed loop).
fn batch_exact_areas(input: &Value) -> Vec<Value> {
    let flat = nums(input.at(0));
    let mut at = 0usize;
    nums(input.at(1))
        .iter()
        .map(|c| {
            let n = *c as usize;
            let pieces: Vec<arcarea::Piece> = (0..n)
                .map(|i| {
                    let b = (at + i) * 12;
                    let f = |k: usize| flat.get(b + k).copied().unwrap_or(f64::NAN);
                    arcarea::Piece {
                        arc: f(0) == 1.0,
                        from: [f(1), f(2), f(3)],
                        to: [f(4), f(5), f(6)],
                        radius: f(7),
                        sweep: f(8),
                        normal: [f(9), f(10), f(11)],
                    }
                })
                .collect();
            at += n;
            match arcarea::exact_area(&pieces) {
                Some(a) => Value::Num(a),
                None => Value::Null,
            }
        })
        .collect()
}

/// Op 23, a batch of boundaries::run_length: input [the runs, each a list of points, and the closed flag of each run (a
/// missing flag is open). Each run's length is run_length of its own points, in the order of the runs.
fn batch_run_lengths(input: &Value) -> Vec<f64> {
    let closed = input.at(1).as_arr().unwrap_or(&[]);
    input
        .at(0)
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .enumerate()
        .map(|(i, run)| boundaries::run_length(&points(run), closed.get(i).and_then(|c| c.as_bool()).unwrap_or(false)))
        .collect()
}

/// Op 25, a batch of curves::apply_frame: input [the frame {r, t}, and the points flat as x, y, z numbers a point]. Each
/// point is taken through the frame, in the order of the points, and the results come back flat the same way.
fn batch_apply_frames(input: &Value) -> Vec<f64> {
    let f = curves::frame_of(input.at(0));
    nums(input.at(1)).chunks_exact(3).flat_map(|p| curves::apply_frame(&f, p)).collect()
}

/// Op 28, a batch of apply_frame over several frames at once: input [the frames (each {r, t}), the number of points of each
/// frame, and every frame's points flat (three numbers a point, in the order of the frames)]. Returns the points through
/// their own frames, flat, in the same order (each point as apply_frame gives it).
fn batch_apply_frame_runs(input: &Value) -> Vec<f64> {
    let frames = input.at(0).as_arr().unwrap_or(&[]);
    let counts = nums(input.at(1));
    let pts = nums(input.at(2));
    let mut out = Vec::with_capacity(pts.len());
    let mut at = 0usize;
    for (k, fv) in frames.iter().enumerate() {
        let f = curves::frame_of(fv);
        let n = counts.get(k).map_or(0, |c| *c as usize) * 3;
        let end = (at + n).min(pts.len());
        for p in pts[at.min(end)..end].chunks_exact(3) {
            out.extend(curves::apply_frame(&f, p));
        }
        at = end;
    }
    out
}

/// Op 27, a batch of curves::arc_through: input [each arc as three points through which it runs, from its start to its
/// end]. Each arc's points come back as a list, in the order of the arcs.
fn batch_arc_throughs(input: &Value) -> Vec<Value> {
    input
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|t| {
            Value::Arr(
                curves::arc_through(&nums(t.at(0)), &nums(t.at(1)), &nums(t.at(2)))
                    .into_iter()
                    .map(Value::Nums)
                    .collect(),
            )
        })
        .collect()
}

rodeo_format::exports!(call);
