//! TEMPORARY (removed before the final commit of stage 2b): op 1199 pdfIndexParity [heldId, units] compares the typed index
//! (pdf_build.rs) with PdfObj::from_value over the Value index, object by object, layer by layer. Op 1198 pdfIndexBuild
//! [heldId, units] builds the typed index alone (not kept) and answers its counts, for the timing.

use rodeo_format::{Obj, Value};

use super::gather::{pdf_index_of, str_of};
use super::pdf_build::pdf_built;
use super::pdf_index::{PdfObj, Strings};
use crate::model_doc::with_doc;
use crate::model_index::index_of;
use crate::model_tree::R;

/// Everything the export reads of an object, with its strings resolved, so two indexes compare by value.
fn render(p: &PdfObj, s: &Strings) -> String {
    format!(
        "{:?}|{:?}|{:?}|{:?}|{:?}|{:?}|{:?}|{}|{:?}|{:?}|{}|{:?}|{}|{:?}|{:?}|{}|{}|{:?}|{:?}",
        s.get(p.id),
        s.get(p.kind),
        p.parent.map(|k| s.get(k)),
        p.class_index,
        s.get(p.class_name),
        p.name.map(|k| s.get(k)),
        p.shape,
        format!("{:?}", p.attrs),
        p.wireframe,
        p.markers,
        format!("{:?}", p.shadow),
        p.fill_map,
        format!("{:?}", p.pattern_scale),
        p.plan_lines,
        p.plan_place,
        format!("{:?}", p.clip),
        format!("{:?}", p.in_classes),
        p.hand_over,
        p.bounds
    )
}

/// Whether an id is one the builder defers: an exact id, or under a deferred prefix (`<id>/`).
fn deferred(id: &str, exact: &[String], prefix: &[String]) -> bool {
    exact.iter().any(|e| e == id) || prefix.iter().any(|p| id.starts_with(p.as_str()))
}

pub fn parity_op(input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or_else(|| "held id".to_string())?;
    let units = str_of(input.at(1)).ok_or_else(|| "units".to_string())?.to_string();
    with_doc(id, |doc| {
        let value_lists = index_of(doc, Some(&units));
        let (built, def) = pdf_built(doc, Some(&units));
        let (mut layers, mut compared, mut skipped, mut mismatch, mut from_err, mut layer_bad, mut layer_err_same) = (0u64, 0u64, 0u64, 0u64, 0u64, 0u64, 0u64);
        let mut first = String::new();
        for (k, list) in value_lists.iter().enumerate() {
            layers += 1;
            match (list, &built.index.layers[k]) {
                (Err(a), Err(b)) => {
                    if a == b {
                        layer_err_same += 1;
                    } else {
                        layer_bad += 1;
                    }
                }
                (Ok(vals), Ok(objs)) => {
                    let mut sv = Strings::default();
                    let mut j = 0usize;
                    for o in vals.iter() {
                        let oid = str_of(o.get("id")).unwrap_or("");
                        if deferred(oid, &def.exact, &def.prefix) {
                            skipped += 1;
                            continue;
                        }
                        let p = match PdfObj::from_value(o, &mut sv) {
                            Ok(p) => p,
                            Err(e) => {
                                from_err += 1;
                                if first.is_empty() {
                                    first = format!("from_value error {e}");
                                }
                                continue;
                            }
                        };
                        if j >= objs.len() {
                            mismatch += 1;
                            if first.is_empty() {
                                first = format!("builder ran out at {oid}");
                            }
                            continue;
                        }
                        let q = &objs[j];
                        j += 1;
                        let (a, b) = (render(&p, &sv), render(q, &built.index.strs));
                        if a == b {
                            compared += 1;
                        } else {
                            mismatch += 1;
                            if first.is_empty() {
                                first = format!("VALUE {}\nBUILT {}", &a[..a.len().min(900)], &b[..b.len().min(900)]);
                            }
                        }
                    }
                    if j != objs.len() {
                        mismatch += (objs.len() - j) as u64;
                        if first.is_empty() {
                            first = format!("builder has {} extra objects in a layer", objs.len() - j);
                        }
                    }
                }
                _ => layer_bad += 1,
            }
        }
        Ok(Obj::new()
            .set("layers", layers as f64)
            .set("compared", compared as f64)
            .set("skipped", skipped as f64)
            .set("mismatch", mismatch as f64)
            .set("fromErr", from_err as f64)
            .set("layerErrSame", layer_err_same as f64)
            .set("layerBad", layer_bad as f64)
            .set("deferredExact", def.exact.len() as f64)
            .set("deferredPrefix", def.prefix.len() as f64)
            .set("first", first)
            .into())
    })
}

/// TEMPORARY op 1201: runs export_op on [held, units, opts] and answers how many Value-index builds it made.
pub fn count_op(input: &Value) -> R<Value> {
    use std::sync::atomic::Ordering;
    let before = crate::model_index::INDEX_BUILDS.load(Ordering::Relaxed);
    let out = super::gather::export_op(input);
    let after = crate::model_index::INDEX_BUILDS.load(Ordering::Relaxed);
    let (ok, n) = match &out {
        Ok(v) => (format!("ok bytes={}", v.as_bytes().map_or(0, |b| b.len())), 1.0),
        Err(e) => (format!("err {}", &e[..e.len().min(200)]), 1.0),
    };
    let _ = n;
    Ok(Obj::new().set("builds", (after - before) as f64).set("result", ok).into())
}

pub fn build_op(input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or_else(|| "held id".to_string())?;
    let units = str_of(input.at(1)).map(str::to_string);
    with_doc(id, |doc| {
        let (built, _def) = pdf_built(doc, units.as_deref());
        let (mut objects, mut bad) = (0usize, 0usize);
        for l in &built.index.layers {
            match l {
                Ok(v) => objects += v.len(),
                Err(_) => bad += 1,
            }
        }
        Ok(Obj::new().set("layers", built.index.layers.len() as f64).set("objects", objects as f64).set("errLayers", bad as f64).into())
    })
}

/// TEMPORARY op 1202 (stage 3c's patch parity): [held, units] answers the PDF index the Doc keeps (patched from the index
/// kept before the last edit, or built whole: `patched` says which) against a fresh build of the same drawing, each
/// object's fields and each layer's records, object by object.
pub fn patch_op(input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or_else(|| "held id".to_string())?;
    let units = str_of(input.at(1)).ok_or_else(|| "units".to_string())?.to_string();
    with_doc(id, |doc| {
        let kept = pdf_index_of(doc, Some(&units))?;
        let (fresh, _def) = pdf_built(doc, Some(&units));
        let guard = doc.memo.pdf_index.borrow();
        let Some(b) = guard.as_ref() else { return Err("the PDF index is not kept".to_string()) };
        let patched = b.patched;
        let (mut compared, mut mismatch, mut layer_bad, mut layers) = (0u64, 0u64, 0u64, 0u64);
        let mut first = String::new();
        for (a, f) in b.layers.iter().zip(fresh.layers.iter()) {
            if a.start != f.start || a.end != f.end || a.runs != f.runs || a.id != f.id {
                mismatch += 1;
                if first.is_empty() {
                    first = format!("layer records differ at {}", f.id);
                }
            }
        }
        if b.layers.len() != fresh.layers.len() {
            mismatch += 1;
        }
        for (la, lf) in kept.layers.iter().zip(fresh.index.layers.iter()) {
            layers += 1;
            match (la, lf) {
                (Err(x), Err(y)) => {
                    if x != y {
                        layer_bad += 1;
                    }
                }
                (Ok(xs), Ok(ys)) => {
                    if xs.len() != ys.len() {
                        mismatch += 1;
                        if first.is_empty() {
                            first = format!("patched {} objects, fresh {}", xs.len(), ys.len());
                        }
                    }
                    for (x, y) in xs.iter().zip(ys.iter()) {
                        let (a, c) = (render(x, &kept.strs), render(y, &fresh.index.strs));
                        if a == c {
                            compared += 1;
                        } else {
                            mismatch += 1;
                            if first.is_empty() {
                                first = format!("PATCHED {}\nFRESH {}", &a[..a.len().min(700)], &c[..c.len().min(700)]);
                            }
                        }
                    }
                }
                _ => layer_bad += 1,
            }
        }
        Ok(Obj::new()
            .set("layers", layers as f64)
            .set("compared", compared as f64)
            .set("mismatch", mismatch as f64)
            .set("layerBad", layer_bad as f64)
            .set("patched", patched)
            .set("first", first)
            .into())
    })
}
