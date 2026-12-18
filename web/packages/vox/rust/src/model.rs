//! index.ts's modelOf in Rust: the faces of vox.wasm's rectangles made into two triangles each, in read.ts's order, with each
//! part's flat arrays (xyz, starts) built as the TypeScript builds them, so the model is the same to the bit.

use rodeo_format::{Obj, Value};

/// Writes one triangle's nine numbers at `t` (modelOf's `tri`). A write past the array's end is dropped, as a typed
/// array's is.
fn tri(q: &mut [f64], t: usize, a: [f64; 3], b: [f64; 3], c: [f64; 3]) {
    let pts = [a, b, c];
    for (j, p) in pts.iter().enumerate() {
        for (d, v) in p.iter().enumerate() {
            if let Some(slot) = q.get_mut(t + 3 * j + d) {
                *slot = *v;
            }
        }
    }
}

/// modelOf (op 2 of vox.wasm, on the raw model op 0 gives): `parts` (each its name and colour), `rects` (eight numbers a
/// rectangle: its part, the axis, the direction, the plane's position, the corner and the size), `skipped`, `frame` and
/// `warnings` when it has any. The result has each part's xyz (18 numbers a rectangle, two triangles of nine) and its
/// starts (nine a face, one more at the end), as read.ts's flat parts.
pub fn model_of(raw: &Value) -> Value {
    let parts = raw.get("parts").as_arr().unwrap_or(&[]);
    let rows = raw.get("rects").nums().unwrap_or_default();
    let n = parts.len();
    // each part's rectangle count, so its arrays are the right size before any face is made
    let mut rects = vec![0usize; n];
    for o in (0..rows.len()).step_by(8) {
        let p = rows[o];
        if p >= 0.0 && (p as usize) < n && p.fract() == 0.0 {
            rects[p as usize] += 1;
        }
    }
    let mut xyz: Vec<Vec<f64>> = rects.iter().map(|&r| vec![0.0; 18 * r]).collect();
    let mut written = vec![0usize; n];
    for o in (0..rows.len()).step_by(8) {
        if o + 8 > rows.len() {
            break;
        }
        let pi = rows[o] as usize;
        if !(rows[o] >= 0.0 && pi < n && rows[o].fract() == 0.0) {
            continue;
        }
        let (a, s, k, u, v, w, h) = (rows[o + 1], rows[o + 2], rows[o + 3], rows[o + 4], rows[o + 5], rows[o + 6], rows[o + 7]);
        let q = &mut xyz[pi];
        // the corner (uu, vv) on the plane: the axis a is k, b = (a + 1) % 3 is uu, d = (a + 2) % 3 is vv
        let x0 = if a == 0.0 { k } else if a == 1.0 { v } else { u };
        let y0 = if a == 0.0 { u } else if a == 1.0 { k } else { v };
        let z0 = if a == 0.0 { v } else if a == 1.0 { u } else { k };
        let p0 = [x0, y0, z0];
        let p1 = if a == 0.0 { [k, u + w, v] } else if a == 1.0 { [v, k, u + w] } else { [u + w, v, k] };
        let p2 = if a == 0.0 { [k, u + w, v + h] } else if a == 1.0 { [v + h, k, u + w] } else { [u + w, v + h, k] };
        let p3 = if a == 0.0 { [k, u, v + h] } else if a == 1.0 { [v + h, k, u] } else { [u, v + h, k] };
        let t = written[pi];
        if s > 0.0 {
            tri(q, t, p0, p1, p2);
            tri(q, t + 9, p0, p2, p3);
        } else {
            tri(q, t, p0, p2, p1);
            tri(q, t + 9, p0, p3, p2);
        }
        written[pi] = t + 18;
    }
    let mut out_parts = Vec::with_capacity(n);
    for (i, p) in parts.iter().enumerate() {
        let starts: Vec<u32> = (0..2 * rects[i] + 1).map(|j| (9 * j) as u32).collect();
        out_parts.push(Value::from(
            Obj::new()
                .set("name", p.get("name").clone())
                .set("xyz", Value::F64s(std::mem::take(&mut xyz[i])))
                .set("starts", Value::U32s(starts))
                .set("color", p.get("color").clone()),
        ));
    }
    let mut out = Obj::new().set("parts", Value::Arr(out_parts)).set("skipped", raw.get("skipped").clone()).set("frame", raw.get("frame").clone());
    if truthy(raw.get("warnings")) {
        out = out.set("warnings", raw.get("warnings").clone());
    }
    out.into()
}

/// Whether a value is truthy in JavaScript (an array always is; undefined, null, false, 0, NaN and "" are not).
fn truthy(v: &Value) -> bool {
    match v {
        Value::Undefined | Value::Null => false,
        Value::Bool(b) => *b,
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Str(s) => !s.is_empty(),
        _ => true,
    }
}
