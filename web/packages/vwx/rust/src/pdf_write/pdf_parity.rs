//! TEMPORARY (removed before the final commit of stage 2b): op 1199 pdfIndexParity [heldId, units] compares the typed index
//! (pdf_build.rs) with PdfObj::from_value over the Value index, object by object, layer by layer. Op 1198 pdfIndexBuild
//! [heldId, units] builds the typed index alone (not kept) and answers its counts, for the timing.

use rodeo_format::{Obj, Value};

use super::gather::str_of;
use super::pdf_build::pdf_index;
use super::pdf_index::{PdfObj, Strings};
use crate::model_doc::with_doc;
use crate::model_index::index_of;
use crate::model_tree::R;

/// Everything the export reads of an object, with its strings resolved, so two indexes compare by value. With `post` off,
/// the fields an expansion's post-pass sets (clip, patternScale, inClasses, shadow, attrs) are left out (part 2's check).
fn render(p: &PdfObj, s: &Strings, post: bool) -> String {
    let skip = |x: String| if post { x } else { "-".to_string() };
    format!(
        "{:?}|{:?}|{:?}|{:?}|{:?}|{:?}|{:?}|{}|{:?}|{:?}|{}|{:?}|{}|{:?}|{:?}|{}|{}|{:?}",
        s.get(p.id),
        s.get(p.kind),
        p.parent.map(|k| s.get(k)),
        p.class_index,
        s.get(p.class_name),
        p.name.map(|k| s.get(k)),
        p.shape,
        skip(format!("{:?}", p.attrs)),
        p.wireframe,
        p.markers,
        skip(format!("{:?}", p.shadow)),
        p.fill_map,
        skip(format!("{:?}", p.pattern_scale)),
        p.plan_lines,
        p.plan_place,
        skip(format!("{:?}", p.clip)),
        skip(format!("{:?}", p.in_classes)),
        p.hand_over
    )
}

/// An expansion's object (its id under another object's: `<id>/<n>`, not a tick part of a dimension).
fn is_expansion(id: &str) -> bool {
    id.contains('/') && !id.contains("/tick")
}

/// Whether an id is one the builder defers: an exact id, or under a deferred prefix (`<id>/`).
fn deferred(id: &str, exact: &[String], prefix: &[String]) -> bool {
    exact.iter().any(|e| e == id) || prefix.iter().any(|p| id.starts_with(p.as_str()))
}

pub fn parity_op(input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or_else(|| "held id".to_string())?;
    let units = str_of(input.at(1)).ok_or_else(|| "units".to_string())?.to_string();
    // mode 1 (part 2): the expansions' post-pass fields are not compared (they are part 3's)
    let post = input.at(2).as_f64().unwrap_or(0.0) != 1.0;
    with_doc(id, |doc| {
        let value_lists = index_of(doc, Some(&units));
        let (built, def) = pdf_index(doc, Some(&units));
        let (mut layers, mut compared, mut skipped, mut mismatch, mut from_err, mut layer_bad, mut layer_err_same) = (0u64, 0u64, 0u64, 0u64, 0u64, 0u64, 0u64);
        let mut first = String::new();
        for (k, list) in value_lists.iter().enumerate() {
            layers += 1;
            match (list, &built.layers[k]) {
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
                        let skip_post = !post && is_expansion(oid);
                        let (a, b) = (render(&p, &sv, !skip_post), render(q, &built.strs, !skip_post));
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

pub fn build_op(input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or_else(|| "held id".to_string())?;
    let units = str_of(input.at(1)).map(str::to_string);
    with_doc(id, |doc| {
        let (built, _def) = pdf_index(doc, units.as_deref());
        let (mut objects, mut bad) = (0usize, 0usize);
        for l in &built.layers {
            match l {
                Ok(v) => objects += v.len(),
                Err(_) => bad += 1,
            }
        }
        Ok(Obj::new().set("layers", built.layers.len() as f64).set("objects", objects as f64).set("errLayers", bad as f64).into())
    })
}
