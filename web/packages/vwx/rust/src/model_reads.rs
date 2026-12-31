//! The Model's 3D reads of one object or one symbol definition on the held drawing, whole (ops 1180 and 1181): heightsOf
//! and symbolPlan in model.ts, each the same answer as the TypeScript (vwxModelReadsWasm.check.ts). The objects' faces
//! come from model3d_walk.rs's objectTriangles walk (op 964's, checked against model3d.ts's). Input: [held id, record,
//! triangle limit, turn steps, Parasolid answers (op 940's form)]; answer: the read's answer, or {a: the answer, q: the
//! bodies the walk met without an answer (queued_value's)} when there are any, which modelReads.ts answers (a second call)
//! or queues.
//! Op 1185: set_placements (a run's placements, see model3dRuns.ts).

use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::model3d_build::model3d_walk::{object_runs_of, NOT_GEOMETRY, PLAN_ONLY};
use crate::model_tree::object_children;

type R<T> = Result<T, String>;

/// A symbol definition's record type (model.ts's symbols map).
const SYMBOL: u32 = 16;
/// symbolPlan draws faces up to this many corners, the convex outline past it.
const PLAN_FACES_MAX: usize = 3 * 3000;

pub fn call(op: u32, input: &Value) -> R<Value> {
    let id = num(input, 0, "the held id")?;
    if op == 1185 {
        return set_placements(id, input);
    }
    if op == 1182 {
        // model3dTree: [id, max, steps, answers]
        let (a, q) = crate::model3d_build::model3d_walk::held_tree(id, input.at(3), num(input, 1, "the triangle limit")?, num(input, 2, "the turn steps")?)?;
        return Ok(if q.is_empty() { a } else { Obj::new().set("a", a).set("q", Value::Arr(q)).into() });
    }
    let r = index(input, 1, "the record")?;
    let max = num(input, 2, "the triangle limit")?;
    let steps = num(input, 3, "the turn steps")?;
    let answers = input.at(4);
    let (a, q) = match op {
        1180 => {
            if crate::held_doc::with_cached_doc(id, |doc| Ok(shows_nothing(doc, r)))? {
                return Ok(Value::Null);
            }
            heights_of(id, r, answers, max, steps)?
        }
        1181 => symbol_plan(id, r, answers, max, steps)?,
        _ => return Err(format!("no operation {op}")),
    };
    // the answer alone when no body waits (most calls): {a, q} only when there are bodies to answer or queue
    Ok(if q.is_empty() { a } else { Obj::new().set("a", a).set("q", Value::Arr(q)).into() })
}

/// The record types the walk (walkChildren in model3d.ts, walk_children here) does something of their own with: plug-in
/// objects, sweeps, solid additions, extrudes, multiple extrudes, 3D loci and polygons, meshes, symbols, walls and slabs.
/// Any other type is walked only through its children (and its body, when it holds one).
const ACTIVE: [u32; 11] = [86, 34, 84, 24, 38, 9, 25, 40, 15, 68, 71];
/// A body record: the walk reads it through its owner and skips it on its own.
const BODY: u32 = 114;
/// How deep shows_nothing looks before it lets the walk decide.
const NOTHING_DEPTH: usize = 32;

/// Whether objectTriangles of record `r` is surely empty without walking it (so op 1180 answers at once, as the TypeScript
/// finds nothing at once): the walk skips its type (NOT_GEOMETRY, PLAN_ONLY), or it is a body, or it is of a type the walk
/// only goes through (not ACTIVE), holds no body, and each of its children is surely empty in the same way. A group of aux
/// records alone is one, as most of a big 2D drawing's groups are, and so are lines, rectangles, polygons and text.
fn shows_nothing(doc: &crate::model_doc::Doc, r: usize) -> bool {
    fn empty(doc: &crate::model_doc::Doc, i: usize, depth: usize) -> bool {
        let ty = doc.tree.ty(i);
        if NOT_GEOMETRY.contains(&(ty as f64)) || PLAN_ONLY.contains(&(ty as f64)) || ty == BODY {
            return true;
        }
        if ACTIVE.contains(&ty) || depth >= NOTHING_DEPTH {
            return false;
        }
        let kids = doc.tree.children(i);
        // (a NURBS surface with no body is drawn from its points)
        if crate::nurbs_mesh::is_bare_surface(ty, kids.iter().map(|&c| doc.tree.ty(c))) {
            return false;
        }
        kids.iter().all(|&c| doc.tree.ty(c) != BODY) && kids.iter().all(|&c| empty(doc, c, depth + 1))
    }
    r < doc.tree.data.len() && empty(doc, r, 0)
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

/// Op 1185: the placements the walks read (model3d_walk.rs's placements_memo: how many times each symbol definition is
/// placed in the whole drawing), set by the caller for a held run of a drawing too big to hold whole (model3dRuns.ts):
/// input [held id, pairs]: the pairs as numbers, (record index in the run, count) each. Set once per held copy, before its
/// first walk (a set after the placements were read is refused, the TypeScript's to take).
fn set_placements(id: f64, input: &Value) -> R<Value> {
    let flat = input.at(1).nums().ok_or_else(|| "the placements are not numbers".to_string())?;
    if flat.len() % 2 != 0 {
        return Err("the placements are index and count pairs".into());
    }
    let pairs: Vec<(usize, f64)> = flat.chunks_exact(2).map(|p| (p[0] as usize, p[1])).collect();
    crate::held_doc::with_cached_doc(id, |doc| {
        doc.memo.placements.set(Ok(pairs)).map_err(|_| "the placements were read already".to_string())?;
        Ok(Value::Bool(true))
    })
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
