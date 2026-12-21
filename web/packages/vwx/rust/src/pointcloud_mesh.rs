//! pointcloud.ts in Rust (op 1410): cloudToMeshFile, a point cloud (LAS, E57) as a MeshFile whose tree's top node holds
//! it as point clouds, one for each classification code.
//!
//!   1410 cloudToMeshFile(cloud, cap) -> MeshFile
//!
//! The same steps as the TypeScript: at most `cap` points by an even stride, a warning when the stride is over 1, and
//! the kept points split by classification code into clouds, in the order the codes first come, each tagged with its
//! code's name ("Points", one cloud, when the cloud has none) and holding its points' colour, intensity and code. A
//! cloud the TypeScript must read: a classification, colour or intensity shorter than the point count (its entries
//! past the end are undefined there), a cap that is not a positive finite number, or a warnings list that is not an
//! array.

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
    let rgb: Option<&Vec<u8>> = match cloud.get("rgb") {
        Value::Bytes(v) => Some(v),
        Value::Undefined | Value::Null => None,
        _ => return Err(hand_over("colours that are not a Uint8Array")),
    };
    let intensity: Option<&Vec<u16>> = match cloud.get("intensity") {
        Value::U16s(v) => Some(v),
        Value::Undefined | Value::Null => None,
        _ => return Err(hand_over("intensities that are not a Uint16Array")),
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
    if classification.is_some_and(|c| c.len() < n) {
        return Err(hand_over("a classification shorter than the point count"));
    }
    if rgb.is_some_and(|c| c.len() < n * 3) {
        return Err(hand_over("colours shorter than the point count"));
    }
    if intensity.is_some_and(|c| c.len() < n) {
        return Err(hand_over("intensities shorter than the point count"));
    }
    let stride = ((n as f64) / cap).ceil().max(1.0);
    let mut warnings = warnings_in;
    if stride > 1.0 {
        warnings.push(format!("kept 1 in {} of the {} points", js::num_to_string(stride), js::num_to_string(n as f64)));
    }
    let stride = stride as usize;
    // each code's place among the clouds, in the order the codes come, and its count of kept points
    let mut slot: [usize; 256] = [usize::MAX; 256];
    let mut codes: Vec<(u8, usize)> = Vec::new();
    let mut i = 0usize;
    match classification {
        Some(c) => {
            while i < n {
                let code = c[i];
                if slot[code as usize] == usize::MAX {
                    slot[code as usize] = codes.len();
                    codes.push((code, 0));
                }
                codes[slot[code as usize]].1 += 1;
                i += stride;
            }
        }
        None => {
            let kept = n.div_ceil(stride);
            if kept > 0 {
                codes.push((0, kept));
            }
        }
    }
    struct Out {
        xyz: Vec<f64>,
        rgb: Option<Vec<u8>>,
        intensity: Option<Vec<u16>>,
        classification: Option<Vec<u8>>,
    }
    let mut outs: Vec<Out> = codes
        .iter()
        .map(|&(_, count)| Out {
            xyz: Vec::with_capacity(count * 3),
            rgb: rgb.map(|_| Vec::with_capacity(count * 3)),
            intensity: intensity.map(|_| Vec::with_capacity(count)),
            classification: classification.map(|_| Vec::with_capacity(count)),
        })
        .collect();
    let mut i = 0usize;
    while i < n {
        let o = &mut outs[match classification {
            Some(c) => slot[c[i] as usize],
            None => 0,
        }];
        o.xyz.extend_from_slice(&xyz[i * 3..i * 3 + 3]);
        if let (Some(into), Some(from)) = (o.rgb.as_mut(), rgb) {
            into.extend_from_slice(&from[i * 3..i * 3 + 3]);
        }
        if let (Some(into), Some(from)) = (o.intensity.as_mut(), intensity) {
            into.push(from[i]);
        }
        if let (Some(into), Some(from)) = (o.classification.as_mut(), classification) {
            into.push(from[i]);
        }
        i += stride;
    }
    let clouds: Vec<Value> = codes
        .iter()
        .zip(outs)
        .map(|(&(code, _), o)| {
            let tag = if classification.is_some() { classification_name(code) } else { "Points".to_string() };
            let mut c = Obj::new().set("tag", tag).set("xyz", Value::F64s(o.xyz));
            if let Some(v) = o.rgb {
                c.put("rgb", Value::Bytes(v));
            }
            if let Some(v) = o.intensity {
                c.put("intensity", Value::U16s(v));
            }
            if let Some(v) = o.classification {
                c.put("classification", Value::Bytes(v));
            }
            Value::from(c)
        })
        .collect();
    let top = Obj::new()
        .set("parts", Value::Arr(vec![]))
        .set("groups", Value::Arr(vec![]))
        .set("instances", Value::Arr(vec![]))
        .set("clouds", Value::Arr(clouds));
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
