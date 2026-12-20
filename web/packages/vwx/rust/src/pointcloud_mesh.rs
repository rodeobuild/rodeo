//! pointcloud.ts in Rust (op 1410): cloudToMeshFile, a point cloud (LAS, E57) as a MeshFile with its points in the
//! tree's top node, each with the tag of its classification.
//!
//!   1410 cloudToMeshFile(cloud, cap) -> MeshFile
//!
//! The same steps as the TypeScript: at most `cap` points by an even stride, a warning when the stride is over 1, and
//! each point's tag from its classification code ("Points" when the cloud has none). The cloud's colour and intensity
//! are not read. A cloud the TypeScript must read: a classification shorter than the point count (its entries past the
//! end are undefined there), a cap that is not a positive finite number, or a warnings list that is not an array.

use rodeo_format::{js, Obj, Value};

type R<T> = Result<T, String>;

/// The ASPRS names of the classification codes the LAS 1.4 table gives (ASPRS_NAMES in pointcloud.ts).
const ASPRS_NAMES: [&str; 19] = [
    "Created, never classified",
    "Unclassified",
    "Ground",
    "Low Vegetation",
    "Medium Vegetation",
    "High Vegetation",
    "Building",
    "Low Point (noise)",
    "Model Key-point",
    "Water",
    "Rail",
    "Road Surface",
    "Overlap Points",
    "Wire - Guard (Shield)",
    "Wire - Conductor (Phase)",
    "Transmission Tower",
    "Wire-structure Connector (Insulator)",
    "Bridge Deck",
    "High Noise",
];

/// classificationName in pointcloud.ts.
fn classification_name(code: u8) -> String {
    match ASPRS_NAMES.get(code as usize) {
        Some(n) => n.to_string(),
        None => format!("Class {code}"),
    }
}

fn hand_over(why: &str) -> String {
    rodeo_format::wasm::to_typescript(why)
}

/// cloudToMeshFile in pointcloud.ts.
fn cloud_to_mesh(cloud: &Value, cap: f64) -> R<Value> {
    let xyz = match cloud.get("xyz") {
        Value::F64s(v) => v,
        _ => return Err(hand_over("a cloud whose xyz is not a Float64Array")),
    };
    let classification: Option<&Vec<u8>> = match cloud.get("classification") {
        Value::Bytes(v) => Some(v),
        Value::Undefined | Value::Null => None,
        _ => return Err(hand_over("a classification that is not a Uint8Array")),
    };
    let mm = match cloud.get("mm") {
        Value::Num(x) => *x,
        _ => return Err(hand_over("a cloud whose mm is not a number")),
    };
    let warnings_in: Vec<String> = match cloud.get("warnings") {
        Value::Arr(items) => {
            let mut out = Vec::with_capacity(items.len());
            for w in items {
                match w {
                    Value::Str(s) => out.push(s.clone()),
                    _ => return Err(hand_over("a warning that is not a string")),
                }
            }
            out
        }
        _ => return Err(hand_over("warnings that are not an array")),
    };
    if !(cap.is_finite() && cap > 0.0) {
        return Err(hand_over("a cap that is not a positive finite number"));
    }
    let n = xyz.len() / 3;
    if let Some(c) = classification {
        if c.len() < n {
            return Err(hand_over("a classification shorter than the point count"));
        }
    }
    let stride = ((n as f64) / cap).ceil().max(1.0);
    let mut warnings = warnings_in;
    if stride > 1.0 {
        warnings.push(format!("kept 1 in {} of the {} points", js::num_to_string(stride), js::num_to_string(n as f64)));
    }
    let stride = stride as usize;
    let mut points: Vec<Value> = Vec::new();
    let mut i = 0usize;
    while i < n {
        let tag = match classification {
            Some(c) => classification_name(c[i]),
            None => "Points".to_string(),
        };
        let at = vec![xyz[i * 3], xyz[i * 3 + 1], xyz[i * 3 + 2]];
        points.push(Value::from(Obj::new().set("at", Value::Nums(at)).set("tag", tag)));
        i += stride;
    }
    let top = Obj::new()
        .set("parts", Value::Arr(vec![]))
        .set("groups", Value::Arr(vec![]))
        .set("instances", Value::Arr(vec![]))
        .set("points", Value::Arr(points));
    let tree = Obj::new().set("symbols", Value::Arr(vec![])).set("top", Value::from(top));
    let frame = Obj::new().set("mm", mm).set("yUp", false);
    let warnings_out: Vec<Value> = warnings.into_iter().map(Value::Str).collect();
    let mesh = Obj::new()
        .set("parts", Value::Arr(vec![]))
        .set("skipped", Value::from(Obj::new()))
        .set("frame", Value::from(frame))
        .set("tree", Value::from(tree))
        .set("warnings", Value::Arr(warnings_out));
    Ok(Value::from(mesh))
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1410 => {
            let cap = match input.at(1) {
                Value::Num(x) => *x,
                _ => return Err(hand_over("a cap that is not a number")),
            };
            cloud_to_mesh(input.at(0), cap)
        }
        _ => Err(format!("no operation {op}")),
    }
}
