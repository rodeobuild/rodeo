//! The 3D view's index buffers (view3d.ts, module 40 ops 4013 to 4015; viewIndex.ts holds the TypeScript bodies).
//! fillIndex writes the vertices of the visible runs, lightTriangles the lighter frame's triangles, ownUvs the
//! drawing's UVs flipped to the view's. Runs are 4 numbers a run (object, part, start, end), as meshPick takes them.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type Res<T> = Result<T, String>;

/// A run list (4 numbers a run). An empty list may come as a plain number[].
fn runs_of(v: &Value) -> Res<&[i32]> {
    match v {
        Value::I32s(a) => Ok(a.as_slice()),
        Value::Nums(n) if n.is_empty() => Ok(&[]),
        _ => Err(to_typescript("the runs are an Int32Array")),
    }
}

/// Whether an object's flag is 0 in `visible`. A number past the flags' end reads undefined in JavaScript, which
/// is not 0, so such an object is not skipped.
fn hidden(visible: &[u8], obj: i32) -> bool {
    obj >= 0 && (obj as usize) < visible.len() && visible[obj as usize] == 0
}

fn num(v: &Value, what: &str) -> Res<f64> {
    v.as_f64().ok_or_else(|| to_typescript(what))
}

pub fn call(own: u32, input: Value) -> Res<Value> {
    match own {
        13 => {
            // 4013 fillIndex(runs, width, visible): the vertex numbers of the runs whose object is visible,
            // start * width up to end * width each, in run order
            let runs = runs_of(input.at(0))?;
            let width = num(input.at(1), "the width is a number")? as i64;
            let visible = input.at(2).as_bytes().ok_or_else(|| to_typescript("the visible flags are bytes"))?;
            // the answer's size first, so the numbers are written once into an array of that size
            let total: usize = runs
                .chunks_exact(4)
                .filter(|r| !hidden(visible, r[0]))
                .map(|r| (r[3] as i64 * width - r[2] as i64 * width).max(0) as usize)
                .sum();
            let mut out: Vec<u32> = Vec::with_capacity(total);
            for r in runs.chunks_exact(4) {
                if hidden(visible, r[0]) {
                    continue;
                }
                let end = r[3] as i64 * width;
                out.extend((r[2] as i64 * width..end).map(|v| v as u32));
            }
            Ok(Value::U32s(out))
        }
        14 => {
            // 4014 lightTriangles(runs, detail, visible | null): the lighter frame's vertex numbers, 3 a triangle.
            // Of each run whose object is visible (all runs when visible is null), `detail` of its triangles spread
            // evenly through it, two at a time; a run of 24 triangles or fewer whole.
            let runs = runs_of(input.at(0))?;
            let detail = num(input.at(1), "the detail is a number")?;
            let visible = match input.at(2) {
                Value::Null => None,
                v => Some(v.as_bytes().ok_or_else(|| to_typescript("the visible flags are bytes"))?),
            };
            let mut out: Vec<u32> = Vec::new();
            for r in runs.chunks_exact(4) {
                if let Some(vis) = visible {
                    if hidden(vis, r[0]) {
                        continue;
                    }
                }
                let start = r[2] as i64;
                let end = r[3] as i64;
                let all = (end - start) as f64;
                // JavaScript's Math.max and Math.ceil: NaN stays NaN, so a NaN detail adds no pair
                let pairs = if all <= 24.0 { 0.0 } else { js::max(12.0, ((all * detail) / 2.0).ceil()) };
                if pairs == 0.0 || pairs * 2.0 >= all {
                    for v in (start * 3)..(end * 3) {
                        out.push(v as u32);
                    }
                    continue;
                }
                let whole = (all / 2.0).floor();
                let mut i = 0.0f64;
                while i < pairs {
                    let v = (start + 2 * ((i * whole) / pairs).floor() as i64) * 3;
                    for k in 0..6i64 {
                        out.push((v + k) as u32);
                    }
                    i += 1.0;
                }
            }
            Ok(Value::U32s(out))
        }
        15 => {
            // 4015 ownUvs(uvs, length): the drawing's UVs with v flipped (1 - v), for the first `length` numbers only.
            // Answers the numbers written, which the caller sets at the start of its array.
            let uvs: &[f32] = match input.at(0) {
                Value::F32s(a) => a.as_slice(),
                Value::Nums(n) if n.is_empty() => &[],
                _ => return Err(to_typescript("the UVs are a Float32Array")),
            };
            let length = num(input.at(1), "the length is a number")?.max(0.0) as usize;
            let w = length.min(uvs.len() & !1);
            let mut out: Vec<f32> = Vec::with_capacity(w);
            for (j, &x) in uvs[..w].iter().enumerate() {
                out.push(if j % 2 == 0 { x } else { (1.0 - x as f64) as f32 });
            }
            Ok(Value::F32s(out))
        }
        _ => Err(format!("no operation {own} in view_index")),
    }
}
