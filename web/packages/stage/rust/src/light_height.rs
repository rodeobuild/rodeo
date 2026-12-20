//! lightHeight.ts's layerTop, step for step: module 5, op 501. The caller passes the triangle lists of the meshes on the
//! layer (the layer filter stays in TypeScript: it is one string compare per mesh). The answer is the highest z of
//! their faces, or null when there are none, read the way the TypeScript reads it: a z above the top so far replaces it,
//! and a NaN never does once the top is set.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// The highest z of the triangles' third coordinates (every third value from the third), null when there are none.
fn layer_top(lists: &[Vec<f64>]) -> Option<f64> {
    let mut top: Option<f64> = None;
    for t in lists {
        let mut i = 2;
        while i < t.len() {
            let z = t[i];
            if top.is_none() || z > top.unwrap_or(f64::NAN) {
                top = Some(z);
            }
            i += 3;
        }
    }
    top
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // layerTop(the layer's triangle lists)
        1 => {
            let items = match input.at(0) {
                Value::Arr(items) => items,
                _ => return Err(to_typescript("the layer's triangles are a list")),
            };
            let mut lists: Vec<Vec<f64>> = Vec::with_capacity(items.len());
            for v in items {
                match v.nums() {
                    Some(t) => lists.push(t),
                    None => return Err(to_typescript("a layer's triangles are numbers")),
                }
            }
            Ok(match layer_top(&lists) {
                Some(z) => Value::Num(z),
                None => Value::Null,
            })
        }
        _ => Err(format!("no light height operation {own}")),
    }
}
