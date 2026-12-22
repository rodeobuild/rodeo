//! @rodeo.build/rhino's hand readers in Rust: the settings, pages, properties, linetypes and mappings that rhino3dm 8.35
//! doesn't give, read from the file's own chunks (the TypeScript in ../src: rhinoSettings.ts, rhinoPages.ts,
//! rhinoProperties.ts, rhinoLinetype.ts, rhinoMapping.ts), to the bit. Built to WebAssembly as ../rhino.wasm
//! (`npx tsx scripts/rust.ts build rhino`).
//!
//! Operations, for wasm.call(op, input):
//!   0 readRhinoPages [bytes, withDetails]        1 readProperties [bytes]
//!   2 readLinetypes [bytes]                      3 readMappings [bytes]
//! and the probes the check uses for the pure helpers and the readers' small functions (read.ts calls the helpers per
//! vertex, so the TypeScript keeps calling them directly):
//!   10 isIdentity [xf]          11 isEvaluatedMapping [record]
//!   12 mappingCoords [record, p, n]   13 placeMapping [record, coords]
//!   14 faceNormal [corners]     15 sphereUv [record, p]
//!   16 uuidAt [bytes, at]       17 componentAttributes [bytes, at]
//!   74 faces_print [corners, starts, groups, mm] (trip prints of faces, mesh.rs)   80 mesh_faces [vertices, faces, mirror, uv, uvw]

pub mod annotation;
pub mod fields;
pub mod flat;
pub mod hatch;
pub mod hatch_fill;
pub mod linetype;
pub mod mesh;
pub mod mapping;
pub mod pages;
pub mod prism;
pub mod properties;
pub mod quads;
pub mod small;
pub mod settings;
pub mod subd;
pub mod trip;
pub mod walk;

use mapping::{place_mapping, rec_of, Coords};
use rodeo_format::{Obj, Value};
use walk::{nums, uuid_at};

/// A Float32Array's values (the prism and flat inputs), or none.
fn f32s_of(v: &Value) -> &[f32] {
    match v {
        Value::F32s(x) => x,
        _ => &[],
    }
}

/// An Int32Array's values (a mesh's vertex of each corner), or none.
fn i32s_of(v: &Value) -> &[i32] {
    match v {
        Value::I32s(x) => x,
        _ => &[],
    }
}

/// The module's operations, for @rodeo.build/format's wasm.ts (numbered as the module comment says).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    // An input of only numbers arrives packed (Nums); the operations read it by position, as an array of values.
    let input = match input {
        Value::Nums(v) => Value::Arr(v.into_iter().map(Value::Num).collect()),
        other => other,
    };
    let bytes = || input.at(0).as_bytes().unwrap_or(&[]);
    match op {
        0 => Ok(pages::read_rhino_pages(bytes(), input.at(1).as_bool().unwrap_or(true))),
        1 => Ok(properties::read_properties(bytes())),
        2 => Ok(linetype::read_linetypes(bytes())),
        3 => Ok(mapping::read_mappings(bytes())),
        10 => {
            let xf = match input.at(0) {
                Value::Null | Value::Undefined => None,
                v => Some(nums(v)),
            };
            Ok(Value::Bool(mapping::is_identity(xf.as_deref())))
        }
        11 => Ok(Value::Bool(mapping::is_evaluated_mapping(&rec_of(input.at(0))))),
        12 => Ok(match mapping::mapping_coords(&rec_of(input.at(0)), &nums(input.at(1)), &nums(input.at(2))) {
            Some(c) => coords_value(c),
            None => Value::Null,
        }),
        13 => {
            let c = coords_of(input.at(1));
            let [u, v] = place_mapping(&rec_of(input.at(0)), c);
            Ok(Value::Nums(vec![u, v]))
        }
        14 => {
            let corners: Vec<Vec<f64>> = match input.at(0) {
                Value::Arr(a) => a.iter().map(nums).collect(),
                _ => Vec::new(),
            };
            Ok(Value::Nums(mapping::face_normal(&corners).to_vec()))
        }
        15 => Ok(match mapping::sphere_uv(&rec_of(input.at(0)), &nums(input.at(1))) {
            Some([u, v]) => Value::Nums(vec![u, v]),
            None => Value::Null,
        }),
        16 => uuid_at(bytes(), input.at(1).as_f64().unwrap_or(f64::NAN)).map(Value::from),
        17 => component_attributes_value(bytes(), input.at(1).as_f64().unwrap_or(f64::NAN)),
        // rhinoGeom: SubD, prisms and flat surfaces (subd.ts, prism.ts, flat.ts), hatch loops (rhinoHatchFill.ts)
        40 => Ok(Value::Num(subd::subd_levels(input.at(0).as_f64().unwrap_or(f64::NAN), input.at(1).as_f64().unwrap_or(f64::NAN)))),
        41 => Ok(subd::net_value(&subd::subdivide_once(&subd::net_of(input.at(0))?))),
        42 => Ok(subd::net_value(&subd::subdivide(&subd::net_of(input.at(0))?, input.at(1).as_f64().unwrap_or(f64::NAN)))),
        43 => Ok(prism::prism_value(prism::prism_of(f32s_of(input.at(0))))),
        44 => Ok(Value::Num(prism::ring_area(&prism::ring_of(input.at(0))))),
        45 => Ok(prism::ring_value(&prism::straightened(&prism::ring_of(input.at(0)), input.at(1).as_f64().unwrap_or(f64::NAN)))),
        46 => Ok(match flat::flat_of(f32s_of(input.at(0)), input.at(1).as_f64().map(|m| m as usize).unwrap_or(flat::MOST_REGIONS)) {
            Some(f) => flat::flat_value(&f),
            None => Value::Null,
        }),
        // prismOf and flatOf as flat numbers (prism.rs's prism_nums, flat.rs's flat_nums), which the TypeScript makes
        // into the objects the writer reads (prism.ts, flat.ts); the same values as 43 and 46
        60 => Ok(prism::prism_nums(prism::prism_of(f32s_of(input.at(0))))),
        61 => Ok(match flat::flat_of(f32s_of(input.at(0)), input.at(1).as_f64().map(|m| m as usize).unwrap_or(flat::MOST_REGIONS)) {
            Some(f) => flat::flat_nums(&f),
            None => Value::Null,
        }),
        47 => Ok(hatch_fill::rings_value(&hatch_fill::hatch_rings(&hatch_fill::loops_of(input.at(0))))),
        48 => Ok(Value::Arr(hatch::read_hatch_records(bytes()).iter().map(hatch::record_value).collect())),
        49 => Ok(Value::Arr(hatch::read_hatch_patterns(bytes()).iter().map(hatch::pattern_value).collect())),
        50 => {
            let (segments, too_fine) = hatch::hatch_strokes(&hatch::record_of(input.at(0)), &hatch::lines_of(input.at(1)));
            Ok(hatch::strokes_value(&segments, too_fine))
        }
        // rhinoAnnotation.ts (dimensions and leaders) and rhinoFields.ts (a page's fields)
        51 => Ok(annotation::display_mm_of(input.at(0).as_f64().unwrap_or(f64::NAN))),
        52 => {
            let plane = input.at(1);
            let style = annotation::Style::of(input.at(2));
            Ok(annotation::shapes_value(annotation::linear_shapes(
                input.at(0),
                annotation::axis_of(plane.get("x")),
                annotation::axis_of(plane.get("y")),
                &style,
                input.at(3).as_f64().unwrap_or(f64::NAN),
                input.at(4).as_str().unwrap_or(""),
            )))
        }
        53 => {
            let style = annotation::Style::of(input.at(1));
            Ok(annotation::shapes_value(annotation::radial_shapes(input.at(0), &style, input.at(2).as_f64().unwrap_or(f64::NAN), input.at(3).as_str().unwrap_or(""))))
        }
        54 => {
            let style = annotation::Style::of(input.at(1));
            Ok(annotation::shapes_value(annotation::angular_shapes(input.at(0), &style, input.at(2).as_f64().unwrap_or(f64::NAN), input.at(3).as_str().unwrap_or(""))))
        }
        55 => {
            let style = annotation::Style::of(input.at(1));
            Ok(annotation::shapes_value(annotation::ordinate_shapes(input.at(0), &style, input.at(2).as_f64().unwrap_or(f64::NAN), input.at(3).as_str().unwrap_or(""))))
        }
        56 => {
            let points: Vec<Option<[f64; 2]>> = input.at(0).as_arr().unwrap_or(&[]).iter().map(annotation::point_of).collect();
            let style = annotation::Style::of(input.at(2));
            Ok(annotation::shapes_value(annotation::leader_shapes(&points, input.at(1).as_str().unwrap_or(""), &style, input.at(3).as_f64().unwrap_or(f64::NAN))))
        }
        57 => match input.at(0).as_str() {
            Some(text) => Ok(Value::Str(fields::fill_fields(text, &fields::Ctx::of(input.at(1))))),
            None => Err(rodeo_format::wasm::to_typescript("a text with a lone surrogate")),
        },
        58 => {
            let n = input.at(0);
            let c = fields::Components {
                year: n.get("year").as_f64().unwrap_or(f64::NAN),
                month: n.get("month").as_f64().unwrap_or(f64::NAN),
                date: n.get("date").as_f64().unwrap_or(f64::NAN),
                day: n.get("day").as_f64().unwrap_or(f64::NAN),
                hours: n.get("hours").as_f64().unwrap_or(f64::NAN),
                minutes: n.get("minutes").as_f64().unwrap_or(f64::NAN),
                seconds: n.get("seconds").as_f64().unwrap_or(f64::NAN),
            };
            Ok(Value::Str(fields::format_date(&c, input.at(1).as_str().unwrap_or(""))))
        }
        // rhinoQuads.ts's quadPairs (the write side): the vertices and the normals, points and corners of one mesh
        67 => {
            let pairs = quads::quad_pairs(
                i32s_of(input.at(0)),
                &nums(input.at(1)),
                &nums(input.at(2)),
                &nums(input.at(3)),
                input.at(4).as_f64().unwrap_or(f64::NAN),
                input.at(5).as_f64().unwrap_or(f64::NAN),
            );
            Ok(quads::pairs_value(&pairs))
        }
        // read.ts's annotation jobs (rhinoAnnotation.ts's annotationShapes): every dimension and leader of a file in one call
        68 => Ok(annotation::jobs_value(input.at(0))),
        // read.ts's page fields (rhinoFields.ts's fillFieldsAll): every text field of a file's pages in one call
        69 => fields::fill_batch(input.at(0)),
        // read.ts's mapped faces (fillMappedUvs): every mapped face's (u, v) of one object in one call
        70 => Ok(mapping::mapped_uvs_value(input.at(0))),
        71 => Ok(mapping::projected_uvs_value(input.at(0))),
        72 => Ok(prism::prisms_value(input.at(0), input.at(1))),
        73 => Ok(trip::print_groups_value(input.at(0), input.at(1), input.at(2))),
        // rhinoTrip.ts's printFaces (the import prints' faces, cut into pieces and printed in one call; mesh.rs)
        74 => Ok(mesh::faces_print_value(&input)),
        // read.ts's meshFaces (rhinoMeshFaces.ts's meshFacesFlat): a mesh's faces held flat, looked up in one call (mesh.rs)
        80 => Ok(mesh::mesh_faces_value(&input)),
        // rhinoTrip.ts's matchRhino (the round trip's match of a drawing to a file's prints): one call per export
        66 => Ok(trip::match_rhino(&input)),
        62..=65 => small::call(op, &input),
        _ => Err(format!("no operation {op}")),
    }
}

fn coords_value(c: Coords) -> Value {
    Obj::new().set("u", c.u).set("v", c.v).set("w", c.w).set("wraps", c.wraps).into()
}

fn coords_of(v: &Value) -> Coords {
    let num = |k: &str| v.get(k).as_f64().unwrap_or(f64::NAN);
    Coords {
        u: num("u"),
        v: num("v"),
        w: num("w"),
        wraps: matches!(v.get("wraps"), Value::Bool(true)),
    }
}

fn component_attributes_value(b: &[u8], at: f64) -> Result<Value, String> {
    let (index, name, id): (f64, Value, String) = linetype::component_attributes(b, at)?;
    Ok(Obj::new().set("index", index).set("name", name).set("id", id).into())
}

rodeo_format::exports!(call);
