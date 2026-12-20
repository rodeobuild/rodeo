//! vector.ts for the reader: a layer's vector mask ('vmsk'): its subpaths (each a run of knots: a preceding control point,
//! an anchor and a leaving control point), closed or open, in canvas pixels, and the mask's flags.

use crate::reader::Rd;
use rodeo_format::{Obj, Value};

#[derive(Clone)]
pub struct Knot {
    pub preceding: [f64; 2],
    pub anchor: [f64; 2],
    pub leaving: [f64; 2],
}

pub struct Subpath {
    pub closed: bool,
    pub operation: f64,
    pub knots: Vec<Knot>,
}

pub struct VectorMask {
    pub disabled: bool,
    pub inverted: bool,
    pub subpaths: Vec<Subpath>,
}

/// An 8.24 fixed-point number, as the path records store coordinates.
fn fixed(v: i32) -> f64 {
    v as f64 / 16777216.0
}

/// vectorMaskOf: a 'vmsk' block read into its subpaths (pixels), or None when it cannot be read (or is not version 3).
///
/// The knots of a subpath are kept in arena slots as the TypeScript shares its arrays: a length record starts a new one, and
/// a knot record after a zero-length subpath still goes into that subpath's array.
pub fn vector_mask_of(data: &[u8], width: f64, height: f64) -> Option<VectorMask> {
    let mut r = Rd::new(data);
    let inner = (|| -> Result<Option<VectorMask>, String> {
        let version = r.u32("vector mask version")?;
        if version != 3 {
            return Ok(None);
        }
        let flags = r.u32("vector mask flags")?;
        let mut subs: Vec<(bool, f64, usize)> = Vec::new();
        let mut arena: Vec<Vec<Knot>> = vec![Vec::new()];
        let mut cur = 0usize;
        let mut closed = false;
        let mut operation = 1.0f64;
        let mut left: i64 = 0;
        while r.left() >= 26.0 {
            let sel = r.u16("a path record")?;
            if sel == 0 || sel == 3 {
                closed = sel == 0;
                left = r.u16("a subpath length")? as i64;
                operation = r.i16("a path operation")? as f64;
                arena.push(Vec::new());
                cur = arena.len() - 1;
                r.skip(20.0, "a subpath length")?;
                if left == 0 {
                    subs.push((closed, operation, cur));
                }
            } else if sel == 1 || sel == 2 || sel == 4 || sel == 5 {
                let mut pts = [0f64; 6];
                for p in pts.iter_mut() {
                    *p = fixed(r.i32("a knot")?);
                }
                let at = |i: usize| [pts[i + 1] * width, pts[i] * height];
                arena[cur].push(Knot { preceding: at(0), anchor: at(2), leaving: at(4) });
                left -= 1;
                if left == 0 {
                    subs.push((closed, operation, cur));
                    arena.push(Vec::new());
                    cur = arena.len() - 1;
                }
            } else if (6..=8).contains(&sel) {
                r.skip(24.0, "a path record")?;
            } else {
                return Ok(None);
            }
        }
        let subpaths = subs.into_iter().map(|(closed, operation, idx)| Subpath { closed, operation, knots: arena[idx].clone() }).collect();
        Ok(Some(VectorMask { disabled: (flags & 4) != 0, inverted: (flags & 1) != 0, subpaths }))
    })();
    inner.unwrap_or(None)
}

fn pair(p: [f64; 2]) -> Value {
    Value::Nums(p.to_vec())
}

/// The mask as the layer's vectorMask value.
pub fn vector_value(vm: &VectorMask) -> Value {
    let subpaths: Vec<Value> = vm
        .subpaths
        .iter()
        .map(|sp| {
            let knots: Vec<Value> = sp
                .knots
                .iter()
                .map(|k| Obj::new().set("preceding", pair(k.preceding)).set("anchor", pair(k.anchor)).set("leaving", pair(k.leaving)).into())
                .collect();
            Obj::new().set("closed", sp.closed).set("operation", sp.operation).set("knots", Value::Arr(knots)).into()
        })
        .collect();
    Obj::new().set("disabled", vm.disabled).set("inverted", vm.inverted).set("subpaths", Value::Arr(subpaths)).into()
}
