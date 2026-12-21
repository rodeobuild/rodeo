//! @rodeo.build/shapefile in Rust: the ESRI Shapefile reader (../src/read.ts) and geo.ts's helpers, step for step, so
//! they give the TypeScript's values to the bit, faster. Built to WebAssembly as ../shapefile.wasm, where the
//! operations below are called; as an rlib, the GeoJSON and KML crates use `geo` and `read` directly.
//!
//! Operations (read.ts's names, the TypeScript sorting the sets by name with localeCompare, which the module does not
//! do): 0 readShapefiles([files]) (a Map of name to bytes), 1 parseShp([bytes]), 2 parseDbf([bytes, cpg, memo]),
//! 3 parsePrj([wkt]), 4 checkIndex([shx, records]), 5 shapefileSet, 6 dbfTable (write.rs; probes), 7 fieldsOf([records]),
//! 8 recordsOf(props, parts), 9 polygonOf([rings]) (its tally comes back as pairs), 10 shapefileSets(name, records, crs),
//! 11 projectionFile(epsg), 12 mergeRings(xy, counts) (merge.rs), 13 scaleXy (scale), 14 arcSamples, 15 distinctPoints
//! (feature.rs: the export's featureOf numbers).

pub mod feature;
pub mod geo;
pub mod jsx;
pub mod merge;
pub mod read;
pub mod text;
pub mod write;

use geo::{crs_value, field_value, Patch};
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/// The module's operations, for @rodeo.build/format's wasm.ts (the numbers are listed in this file's head).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => {
            let files: Vec<(String, &[u8])> = input.at(0).entries().into_iter().map(|(k, v)| (k.as_str().unwrap_or("").to_string(), v.as_bytes().unwrap_or(&[]))).collect();
            let sets = read::read_shapefiles(&files)?;
            Ok(read::sets_value(&sets))
        }
        1 => {
            let r = read::parse_shp(input.at(0).as_bytes().unwrap_or(&[]))?;
            Ok(shp_value(&r))
        }
        2 => {
            let memo_value = input.at(2);
            let bytes = memo_value.get("bytes").as_bytes();
            let memo = match memo_value {
                Value::Obj(_) => Some(read::MemoFile { bytes: bytes.unwrap_or(&[]), dbt: memo_value.get("kind").as_str() == Some("dbt") }),
                _ => None,
            };
            let cpg = input.at(1).as_str().map(|s| s.to_string());
            let d = read::parse_dbf(input.at(0).as_bytes().unwrap_or(&[]), cpg.as_deref(), memo.as_ref())?;
            Ok(Obj::new()
                .set("fields", Value::Arr(d.fields.iter().map(field_value).collect()))
                .set("rows", Value::Arr(d.rows.into_iter().map(Value::Arr).collect()))
                .set("version", d.version as f64)
                .set("codePage", d.code_page.as_str())
                .set("memo", Obj::new().set("fields", d.memo_fields).set("read", d.memo_read))
                .into())
        }
        3 => Ok(crs_value(&read::parse_prj(input.at(0).as_str().unwrap_or("")))),
        4 => {
            let records: Vec<(usize, usize)> = match input.at(1) {
                Value::Arr(items) => items.iter().map(|r| (r.get("offset").as_f64().unwrap_or(0.0) as usize, r.get("length").as_f64().unwrap_or(0.0) as usize)).collect(),
                _ => Vec::new(),
            };
            let notes = read::check_index(input.at(0).as_bytes().unwrap_or(&[]), &records);
            Ok(Value::Arr(notes.into_iter().map(Value::Str).collect()))
        }
        5 => write::set_op(input.at(0)),
        6 => write::dbf_op(input.at(0)),
        7 => geo::fields_op(&input),
        8 => geo::records_op(&input),
        9 => geo::polygon_op(&input),
        10 => geo::sets_op(&input),
        11 => write::projection_op(&input),
        12 => {
            let xy: Vec<f64> = input.at(0).nums().unwrap_or_default();
            let counts: Vec<u32> = input.at(1).nums().unwrap_or_default().into_iter().map(|c| c as u32).collect();
            Ok(Value::Arr(merge::merge_rings(&xy, &counts).into_iter().map(|p| Value::Nums(p.into_iter().map(|i| i as f64).collect())).collect()))
        }
        // scaleXy([xy, mm]): every coordinate divided by mm, the points' x and y in turn (the export's scale from millimetres)
        13 => {
            let xy = input.at(0).nums().unwrap_or_default();
            let mm = input.at(1).as_f64().unwrap_or(f64::NAN);
            Ok(rodeo_format::Value::Nums(xy.iter().map(|v| v / mm).collect()))
        }
        // arcSamples([cx, cy, rx, ry, start, sweep, n, full]): an arc's points (feature.rs; the editor's featureOf)
        14 => {
            let v = input.at(0).nums().unwrap_or_default();
            let at = |i: usize| v.get(i).copied().unwrap_or(f64::NAN);
            Ok(rodeo_format::Value::Nums(feature::arc_samples(at(0), at(1), at(2), at(3), at(4), at(5), at(6), at(7) != 0.0)))
        }
        // distinctPoints(xy): a polyline's points without each repeat of the one before (feature.rs)
        15 => Ok(rodeo_format::Value::Nums(feature::distinct_points(&input.at(0).nums().unwrap_or_default()))),
        // scaleXyRoom([at, n, mm]): the n f64s at `at` (a room the TypeScript wrote, 8-byte aligned) each divided by mm, in place
        1013 => scale_room(&input),
        // distinctPointsRoom([at, n]): the n/2 points at `at` in place, the kept ones packed to its start; answers the kept count
        1015 => distinct_room(&input),
        _ => Err(format!("no operation {op}")),
    }
}

/// What parseShp gives, as read.ts's ShpRead object.
fn shp_value(r: &read::ShpRead) -> Value {
    let features = geo::features_flat(&r.features);
    let patches = Value::Arr(
        r.patches
            .iter()
            .map(|p: &Patch| {
                Obj::new()
                    .set("feature", p.feature)
                    .set("faces", Value::Arr(p.faces.iter().map(|f| Value::Nums(f.to_vec())).collect()))
                    .into()
            })
            .collect(),
    );
    let records = Value::Arr(
        r.records
            .iter()
            .map(|&(offset, length)| Obj::new().set("offset", offset).set("length", length).into())
            .collect(),
    );
    let measures = Value::Arr(r.measures.iter().map(|m| m.map_or(Value::Null, Value::Num)).collect());
    Obj::new()
        .set("features", features)
        .set("skipped", r.skipped)
        .set("patches", patches)
        .set("records", records)
        .set("measures", measures)
        .set("empty", r.empty)
        .set("damaged", r.damaged)
        .set("varyingM", r.varying_m)
        .set("shortParts", r.short_parts)
        .set("zShapes", r.z_shapes)
        .into()
}

/// The room of `n` f64s at byte `at`, which the TypeScript wrote into the module (wasm.room) and reads back after the call.
/// Its address must be 8-byte aligned (the TypeScript puts the room at an aligned address).
///
/// # Safety
/// The caller must not touch the room during the call; the slice is the only view of it while the call runs.
unsafe fn room_f64<'a>(at: usize, n: usize) -> Result<&'a mut [f64], String> {
    if n == 0 {
        return Ok(&mut []);
    }
    if at == 0 || at % 8 != 0 {
        return Err(to_typescript("the room is empty or not aligned to 8 bytes"));
    }
    Ok(std::slice::from_raw_parts_mut(at as *mut f64, n))
}

/// scaleXyRoom([at, n, mm]) (op 1013): each of the n f64s at `at` divided by mm, in place (scale.ts scaleXy routes here).
/// A division is the same to the bit as the TypeScript's loop; the answer is the room itself, read back by the TypeScript.
fn scale_room(input: &Value) -> Result<Value, String> {
    let at = input.at(0).as_f64().ok_or_else(|| to_typescript("the room is not a number"))? as usize;
    let n = input.at(1).as_f64().ok_or_else(|| to_typescript("the count is not a number"))? as usize;
    let mm = input.at(2).as_f64().ok_or_else(|| to_typescript("the unit is not a number"))?;
    // SAFETY: the TypeScript wrote n f64s at `at` and reads them only after this call returns
    let xy = unsafe { room_f64(at, n)? };
    for v in xy.iter_mut() {
        *v /= mm;
    }
    Ok(Value::Null)
}

/// distinctPointsRoom([at, n]) (op 1015): the points (x, y pairs, n f64s) at `at` with each point equal to the one before it
/// left out, packed to the room's start in place (the same test as feature.rs's distinct_points, on the original neighbour).
/// Answers the number of f64s kept (twice the points).
fn distinct_room(input: &Value) -> Result<Value, String> {
    let at = input.at(0).as_f64().ok_or_else(|| to_typescript("the room is not a number"))? as usize;
    let n = input.at(1).as_f64().ok_or_else(|| to_typescript("the count is not a number"))? as usize;
    // SAFETY: as scale_room
    let xy = unsafe { room_f64(at, n)? };
    let pts = n / 2;
    let mut kept = 0usize;
    let (mut px, mut py) = (f64::NAN, f64::NAN);
    for i in 0..pts {
        let (x, y) = (xy[2 * i], xy[2 * i + 1]);
        // the neighbour is the original point i - 1, read before anything is written over it
        if i == 0 || x != px || y != py {
            xy[kept] = x;
            xy[kept + 1] = y;
            kept += 2;
        }
        px = x;
        py = y;
    }
    Ok(Value::Num(kept as f64))
}

rodeo_format::exports!(call);
