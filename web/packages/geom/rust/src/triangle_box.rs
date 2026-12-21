//! The box of several triangle lists (rhinoLayouts.ts's boxOf, the box of a section's cut meshes), in Rust. Module 66.
//!   6601 triangleBox(lists): each list is a flat run of triangle corners (x y z, nine numbers a triangle). The box runs
//!        over every whole triangle of every list, with js::min and js::max as the TypeScript's Math.min and Math.max
//!        (a NaN stays NaN, so the box then fails its test). Output: null when the lower corner is not at or below the
//!        upper one (no triangles, or a NaN), else [lo x, lo y, lo z, hi x, hi y, hi z].
//! Same values to the bit as triangleBoxTs in TypeScript.

use rodeo_format::js;
use rodeo_format::Value;

fn nums_of(v: &Value) -> Result<Vec<f64>, String> {
    Ok(match v {
        Value::F32s(a) => a.iter().map(|x| *x as f64).collect(),
        Value::F64s(a) | Value::Nums(a) => a.clone(),
        Value::U16s(a) => a.iter().map(|x| *x as f64).collect(),
        Value::U32s(a) => a.iter().map(|x| *x as f64).collect(),
        Value::I32s(a) => a.iter().map(|x| *x as f64).collect(),
        _ => return Err("a list of triangle corners".into()),
    })
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let lists = match input.at(0) {
                Value::Arr(a) => a.iter().map(nums_of).collect::<Result<Vec<_>, _>>()?,
                _ => return Err("the lists must be an array".into()),
            };
            let mut lo = [f64::INFINITY; 3];
            let mut hi = [f64::NEG_INFINITY; 3];
            for list in &lists {
                let mut i = 0usize;
                while i + 2 < list.len() {
                    for k in 0..3 {
                        lo[k] = js::min(lo[k], list[i + k]);
                        hi[k] = js::max(hi[k], list[i + k]);
                    }
                    i += 3;
                }
            }
            if lo[0] <= hi[0] {
                Ok(Value::Nums(vec![lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]]))
            } else {
                Ok(Value::Null)
            }
        }
        _ => Err(format!("no operation 66{:02} in triangle box", own)),
    }
}
