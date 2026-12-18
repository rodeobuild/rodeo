//! The Model's 3D reads of one object or one symbol definition on the held drawing, whole (ops 1180 and 1181): heightsOf
//! and symbolPlan in model.ts, each the same answer as the TypeScript (vwxModelReadsWasm.check.ts). The objects' faces
//! come from model3d_walk.rs's objectTriangles walk (op 964's, checked against model3d.ts's). Input: [held id, record,
//! triangle limit, turn steps, Parasolid answers (op 940's form)]; answer: {a: the answer, q: the bodies the walk met
//! without an answer (queued_value's)}, which modelReads.ts answers (a second call) or queues.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::model3d_build::model3d_walk::object_runs_of;
use crate::model_tree::object_children;

type R<T> = Result<T, String>;

/// A symbol definition's record type (model.ts's symbols map).
const SYMBOL: u32 = 16;
/// symbolPlan draws faces up to this many corners, the convex outline past it.
const PLAN_FACES_MAX: usize = 3 * 3000;

pub fn call(op: u32, input: &Value) -> R<Value> {
    let id = num(input, 0, "the held id")?;
    let r = index(input, 1, "the record")?;
    let max = num(input, 2, "the triangle limit")?;
    let steps = num(input, 3, "the turn steps")?;
    let answers = input.at(4);
    let (a, q) = match op {
        1180 => heights_of(id, r, answers, max, steps)?,
        1181 => symbol_plan(id, r, answers, max, steps)?,
        _ => return Err(format!("no operation {op}")),
    };
    Ok(Obj::new().set("a", a).set("q", Value::Arr(q)).into())
}

/// heightsOf(id): the lowest and highest z of the object's faces (every third number of each run from the third),
/// as [min, max]; null when it has none.
fn heights_of(id: f64, r: usize, answers: &Value, max: f64, steps: f64) -> R<(Value, Vec<Value>)> {
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    let recs = |doc: &crate::model_doc::Doc| if r < doc.tree.data.len() { vec![r] } else { Vec::new() };
    let q = object_runs_of(id, &recs, answers, max, steps, &mut |t| {
        let mut i = 2;
        while i < t.len() {
            // `<` and `>` as the TypeScript: a NaN is never taken
            if t[i] < lo {
                lo = t[i];
            }
            if t[i] > hi {
                hi = t[i];
            }
            i += 3;
        }
    })?;
    Ok((if lo <= hi { Value::Nums(vec![lo, hi]) } else { Value::Null }, q))
}

/// symbolPlan(index) of the definition at record `r`: {tris} the corners (x, y pairs, six numbers a triangle) of the
/// faces seen from above when there are no more than PLAN_FACES_MAX corners, else {hull} their convex outline's
/// corners; null when it shows fewer than three.
fn symbol_plan(id: f64, r: usize, answers: &Value, max: f64, steps: f64) -> R<(Value, Vec<Value>)> {
    let mut flat: Vec<f64> = Vec::new();
    let q = object_runs_of(
        id,
        &|doc| {
            if r >= doc.tree.data.len() || doc.tree.ty(r) != SYMBOL {
                return Vec::new();
            }
            object_children(&doc.tree, r)
        },
        answers,
        max,
        steps,
        &mut |t| {
            let mut i = 0;
            while i + 2 < t.len() {
                flat.push(t[i]);
                flat.push(t[i + 1]);
                i += 3;
            }
        },
    )?;
    let mut corners: Vec<(f64, f64)> = Vec::with_capacity(flat.len() / 2);
    let mut i = 0;
    while i + 1 < flat.len() {
        if flat[i].is_finite() && flat[i + 1].is_finite() {
            corners.push((flat[i], flat[i + 1]));
        }
        i += 2;
    }
    if corners.len() < 3 {
        return Ok((Value::Null, q));
    }
    if corners.len() <= PLAN_FACES_MAX {
        let whole = corners.len() / 3 * 3;
        let mut out = Vec::with_capacity(whole * 2);
        for &(x, y) in &corners[..whole] {
            out.push(x);
            out.push(y);
        }
        return Ok((Obj::new().set("tris", Value::F64s(out)).into(), q));
    }
    // the TypeScript's sort: (a.x - b.x) || (a.y - b.y), a stable sort (both sides' sorts are stable, so the order is the same)
    let mut sorted = corners;
    sorted.sort_by(|a, b| {
        let d = a.0 - b.0;
        let d = if d != 0.0 { d } else { a.1 - b.1 };
        d.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal)
    });
    let cross = |o: (f64, f64), a: (f64, f64), b: (f64, f64)| (a.0 - o.0) * (b.1 - o.1) - (a.1 - o.1) * (b.0 - o.0);
    let half = |pts: &mut dyn Iterator<Item = (f64, f64)>| -> Vec<(f64, f64)> {
        let mut h: Vec<(f64, f64)> = Vec::new();
        for p in pts {
            while h.len() >= 2 && cross(h[h.len() - 2], h[h.len() - 1], p) <= 0.0 {
                h.pop();
            }
            h.push(p);
        }
        h.pop();
        h
    };
    let mut hull = half(&mut sorted.iter().copied());
    hull.extend(half(&mut sorted.iter().rev().copied()));
    if hull.len() < 3 {
        return Ok((Value::Null, q));
    }
    let mut out = Vec::with_capacity(hull.len() * 2);
    for (x, y) in hull {
        out.push(x);
        out.push(y);
    }
    Ok((Obj::new().set("hull", Value::F64s(out)).into(), q))
}

fn num(input: &Value, i: usize, what: &str) -> R<f64> {
    input.at(i).as_f64().ok_or_else(|| format!("{what} is not a number"))
}

fn index(input: &Value, i: usize, what: &str) -> R<usize> {
    let x = num(input, i, what)?;
    if x.fract() != 0.0 || x < 0.0 {
        return Err(to_typescript("not a record index"));
    }
    Ok(x as usize)
}
