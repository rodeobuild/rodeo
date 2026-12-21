//! simplify.ts's simplifiedRecord, the rewrite and the bounds, in Rust (op 1304). The TypeScript keeps the guards, the fixed
//! corners (VERTEX_CODE, texture dictionaries), keptVertices (op 1290) and the removed count; the module gives the new record
//! bytes and the bounds of the kept points.
//!
//!   1304 simplifiedRewrite(data, three, at, stride, countAt, keep) -> { data, bounds }
//!
//! `data` is the record's bytes, `three` 1 for a 3D polygon (25) and 0 for a 2D one, `at` where its vertices start, `stride`
//! the bytes of each vertex, `countAt` where its vertex count is, and `keep` the indices of the kept vertices in order (each
//! within the record, as the TypeScript checked). `data` is the new record: the header up to the vertices, its length and count
//! set, then the kept vertices' bytes. `bounds` is the lower x, y, z then the upper x, y, z of the kept points (a 2D point has
//! no z: its z stays infinite, as the TypeScript's loop leaves it). A 2D point is stored y then x; a 3D one x, y, z.

use rodeo_format::js;
use rodeo_format::Value;

fn f64_at(b: &[u8], o: usize) -> f64 {
    f64::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3], b[o + 4], b[o + 5], b[o + 6], b[o + 7]])
}

pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        1304 => {
            let d = match input.at(0).as_bytes() {
                Some(b) => b,
                None => return Err(rodeo_format::wasm::to_typescript("a record that is not bytes")),
            };
            let three = matches!(input.at(1), Value::Num(t) if *t != 0.0);
            let num = |v: &Value| v.as_f64().map(|x| x as usize).unwrap_or(0);
            let at = num(input.at(2));
            let stride = num(input.at(3));
            let count_at = num(input.at(4));
            let keep: Vec<usize> = match input.at(5).nums() {
                Some(k) => k.iter().map(|&x| x as usize).collect(),
                None => return Err(rodeo_format::wasm::to_typescript("keep that is not a list of numbers")),
            };
            let mut out = Vec::with_capacity(at + stride * keep.len());
            out.extend_from_slice(&d[..at]);
            let len = out.len() + stride * keep.len();
            out.resize(len, 0);
            out[..8].copy_from_slice(&(len as u64).to_le_bytes());
            out[count_at..count_at + 2].copy_from_slice(&(keep.len() as u16).to_le_bytes());
            let mut lo = [f64::INFINITY; 3];
            let mut hi = [f64::NEG_INFINITY; 3];
            for (k, &i) in keep.iter().enumerate() {
                let off = at + stride * i;
                out[at + stride * k..at + stride * (k + 1)].copy_from_slice(&d[off..off + stride]);
                let p: [f64; 3] = if three {
                    [f64_at(d, off), f64_at(d, off + 8), f64_at(d, off + 16)]
                } else {
                    [f64_at(d, off + 8), f64_at(d, off), f64::NAN]
                };
                let dims = if three { 3 } else { 2 };
                for c in 0..dims {
                    lo[c] = js::min(lo[c], p[c]);
                    hi[c] = js::max(hi[c], p[c]);
                }
            }
            Ok(Value::obj()
                .set("data", Value::Bytes(out))
                .set("bounds", Value::F64s(vec![lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]]))
                .into())
        }
        _ => Err(format!("no operation {op}")),
    }
}
