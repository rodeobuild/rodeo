//! @rodeo.build/blend in Rust: the Blender reader (../src/read.ts) and its bevel solids (../src/blendBevel.ts), step for
//! step, so they give the TypeScript's values exactly, faster. Built to WebAssembly as ../blend.wasm
//! (`npx tsx scripts/rust.ts build blend`), where the operations below take the TypeScript's inputs; as an rlib, the
//! `bevel` functions are the library's own.

pub mod bevel;
pub mod curve;
pub mod flat;
pub mod jsx;
pub mod mesh;
pub mod nurb;
pub mod object;
pub mod read;
pub mod scene;
pub mod top;
pub mod view;
pub mod xform;

/// The picture types a texture can be drawn from, by the bytes' first signature (read.ts's mimeOf): PNG or JPEG, else None.
pub fn mime_of(b: &[u8]) -> Option<&'static str> {
    if b.len() >= 8 && b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4e && b[3] == 0x47 {
        return Some("image/png");
    }
    if b.len() >= 3 && b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff {
        return Some("image/jpeg");
    }
    None
}

use bevel::{BevelFill, Profile, ProfilePoint, ProfileSpec, SolidSpec};
use rodeo_format::{Obj, Value};

/// A number array as the TypeScript passed it (a plain number[] or an array of numbers in any form).
fn nums(v: &Value) -> Option<Vec<f64>> {
    match v {
        Value::Nums(n) => Some(n.clone()),
        Value::F64s(n) => Some(n.clone()),
        Value::F32s(n) => Some(n.iter().map(|&x| x as f64).collect()),
        Value::Arr(items) => Some(items.iter().map(|i| i.as_f64().unwrap_or(f64::NAN)).collect()),
        _ => None,
    }
}

/// A list of (x, y) pairs as the TypeScript passed it: each a number[] of two, or an array of two numbers.
fn pairs(v: &Value) -> Option<Vec<(f64, f64)>> {
    match v {
        Value::Arr(items) => Some(
            items
                .iter()
                .map(|p| {
                    let n = nums(p).unwrap_or_default();
                    (n.first().copied().unwrap_or(f64::NAN), n.get(1).copied().unwrap_or(f64::NAN))
                })
                .collect(),
        ),
        _ => None,
    }
}

fn fill_of(v: &Value) -> BevelFill {
    match v.as_str() {
        Some("back") => BevelFill::Back,
        Some("front") => BevelFill::Front,
        Some("half") => BevelFill::Half,
        _ => BevelFill::Full,
    }
}

fn flat_pairs(pts: &[(f64, f64)]) -> Value {
    let mut out = Vec::with_capacity(pts.len() * 2);
    for &(x, y) in pts {
        out.push(x);
        out.push(y);
    }
    Value::Nums(out)
}

fn profile_value(p: &Profile) -> Value {
    Obj::new().set("pts", flat_pairs(&p.pts)).set("closed", p.closed).into()
}

/// The module's operations, for @rodeo.build/format's wasm.ts. Operations 0 to 2 are the readers; 3 to 7 are blendBevel's
/// functions, which the check compares with the TypeScript one by one.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        3 => {
            // solidSweep([pts, spec])
            let pts = nums(input.at(0)).unwrap_or_default();
            let s = input.at(1);
            let tangents = nums(s.get("tangents"));
            let profile = pairs(s.get("profile"));
            let section_pts = pairs(s.get("section").get("pts"));
            let section = section_pts.map(|pts| Profile { pts, closed: s.get("section").get("closed").as_bool() == Some(true) });
            let spec = SolidSpec {
                closed: s.get("closed").as_bool() == Some(true),
                is3d: s.get("is3D").as_bool() == Some(true),
                radius: s.get("radius").as_f64().unwrap_or(f64::NAN),
                resolution: s.get("resolution").as_f64().unwrap_or(f64::NAN) as i64,
                caps: s.get("caps").as_bool() == Some(true),
                extrude: s.get("extrude").as_f64().unwrap_or(f64::NAN),
                fill: if s.get("fill").is_undefined() { None } else { Some(fill_of(s.get("fill"))) },
                tangents: tangents.as_deref(),
                profile: profile.as_deref(),
                section: section.as_ref(),
            };
            Ok(match bevel::solid_sweep(&pts, &spec) {
                None => Value::Null,
                Some(sw) => Obj::new()
                    .set("faces", Value::Arr(sw.faces.into_iter().map(Value::Nums).collect()))
                    .set("first", Value::Nums(sw.first))
                    .set("last", Value::Nums(sw.last))
                    .into(),
            })
        }
        4 => {
            // bevelReversed(rings)
            let rings: Vec<Vec<f64>> = input.at(0).as_arr().unwrap_or(&[]).iter().map(|r| nums(r).unwrap_or_default()).collect();
            Ok(Value::Arr(bevel::bevel_reversed(&rings).into_iter().map(Value::Bool).collect()))
        }
        5 => {
            // fillFaces(rings)
            let rings: Vec<Vec<f64>> = input.at(0).as_arr().unwrap_or(&[]).iter().map(|r| nums(r).unwrap_or_default()).collect();
            Ok(match bevel::fill_faces(&rings) {
                None => Value::Null,
                Some(f) => Value::Arr(f.into_iter().map(Value::Nums).collect()),
            })
        }
        6 => {
            // curveProfileSegments(spec)
            let s = &input;
            let points: Vec<ProfilePoint> = s
                .get("points")
                .as_arr()
                .unwrap_or(&[])
                .iter()
                .map(|p| {
                    let h1l = nums(p.get("h1Loc")).unwrap_or_default();
                    let h2l = nums(p.get("h2Loc")).unwrap_or_default();
                    ProfilePoint {
                        x: p.get("x").as_f64().unwrap_or(f64::NAN),
                        y: p.get("y").as_f64().unwrap_or(f64::NAN),
                        h1: p.get("h1").as_f64().unwrap_or(f64::NAN),
                        h2: p.get("h2").as_f64().unwrap_or(f64::NAN),
                        h1_loc: [h1l.first().copied().unwrap_or(f64::NAN), h1l.get(1).copied().unwrap_or(f64::NAN)],
                        h2_loc: [h2l.first().copied().unwrap_or(f64::NAN), h2l.get(1).copied().unwrap_or(f64::NAN)],
                    }
                })
                .collect();
            let spec = ProfileSpec {
                points,
                straight_edges: s.get("straightEdges").as_bool() == Some(true),
                even_lengths: s.get("evenLengths").as_bool() == Some(true),
                segments: s.get("segments").as_f64().unwrap_or(f64::NAN) as i64,
            };
            Ok(match bevel::curve_profile_segments(&spec) {
                None => Value::Null,
                Some(pts) => {
                    let mut out = Vec::with_capacity(pts.len() * 2);
                    for p in pts {
                        out.push(p.x);
                        out.push(p.y);
                    }
                    Value::Nums(out)
                }
            })
        }
        7 => {
            // bevelProfile([radius, extrude, resolution, fill, profile])
            let radius = input.at(0).as_f64().unwrap_or(f64::NAN);
            let extrude = input.at(1).as_f64().unwrap_or(f64::NAN);
            let resolution = input.at(2).as_f64().unwrap_or(f64::NAN) as i64;
            let fill = fill_of(input.at(3));
            let profile = pairs(input.at(4));
            let p = bevel::bevel_profile(radius, extrude, resolution, fill, profile.as_deref());
            Ok(profile_value(&p))
        }
        0 => {
            // parseBlend([bytes, name]): the file's whole read; a RangeError there is "it ends early"
            let bytes = input.at(0).as_bytes().unwrap_or(&[]).to_vec();
            read_file(&bytes, |r| r.read(), true)
        }
        1 => {
            // blendMaterials([bytes])
            let bytes = input.at(0).as_bytes().unwrap_or(&[]).to_vec();
            read_file(&bytes, |r| r.materials().map(|ms| Value::Arr(ms.iter().map(|m| m.to_value()).collect())), true)
        }
        2 => {
            // blendUvSums([bytes]): a RangeError passes on with its own words
            let bytes = input.at(0).as_bytes().unwrap_or(&[]).to_vec();
            read_file(&bytes, |r| r.uv_sums(), false)
        }
        _ => Err(format!("no operation {op}")),
    }
}

/// Unpacks the file, reads it, and maps the reader's refusals to the messages the TypeScript throws: a RangeError is
/// "it ends early" where `ends_early` (parseBlend, blendMaterials), else its own words; a hand-off goes to the TypeScript.
fn read_file<T: Into<Value>>(bytes: &[u8], f: impl FnOnce(&mut read::Reader) -> read::R<T>, ends_early: bool) -> Result<Value, String> {
    let fail = |e: read::Fail| -> String {
        match e {
            read::Fail::Range(m) => {
                if ends_early {
                    "it ends early".to_string()
                } else {
                    m
                }
            }
            read::Fail::Msg(m) => m,
            read::Fail::Hand(why) => rodeo_format::wasm::to_typescript(&why),
        }
    };
    let unpacked = read::unpack(bytes).map_err(fail)?;
    let mut r = read::Reader::new(&unpacked).map_err(fail)?;
    f(&mut r).map(Into::into).map_err(fail)
}

rodeo_format::exports!(call);
