//! The probes for model.ts's helpers (slice 11a, operations 780 to 839; lib.rs dispatches them here). Each operation
//! takes a list of cases and gives one result per case, each as `[true, value]` or `[false, message]` (a case that throws
//! in the TypeScript gives its message, so the check compares both outcomes to the bit).
//!
//! Two forms:
//!   data-only   input = [cases]; a case is the function's arguments (record bytes first, then the rest)
//!   tree        input = [records, parents, cases]; the records are the drawing's record bytes in stream order, `parents`
//!               each record's holder (-1 for a top-level record, as buildTree hangs them), and a case is [index, ...args]:
//!               the record's index first, then the rest of the function's arguments.
//!
//! A hand-off to the TypeScript (to_typescript) fails the whole call, so the TypeScript reads it.
//!
//!   780 layerShift [d]                    781 layerKindAt [d]              782 layerNameAt [d]
//!   783 layerElevationAt [d]              784 layerPageAt [d]              785 pageOf [d]
//!   786 viewOf [d]                        787 visibility [code]            788 usableLayers [layers, thickness]
//!   789 layerTexts [d]                    790 fits [d, off, size]          791 layerElevationOf            [tree]
//!   792 layerTailFits [d, s]              793 layerNameFits [d, s]         794 placedBounds [d, ty, m]
//!   795 inSolid                [tree]     796 guidOf                [tree]  797 meshPlan             [tree]
//!   798 instancePlacement3 [d]            799 composePlacement3 [outer, inner]
//!   800 placedMeshPlan [tree: index, p]   801 meshPlanThrough [tree: index, place|null]
//!   802 meshShowsInPlan        [tree]     803 drawsPlan (a group)  [tree]  804 shapeOf [tree]
//!   838 edgesShowOnLayer       [tree]
//!   805 placedShape [tree: index, m, upright]
//!   806 outlineThrough [shape, m]         807 hold [info, held]             808 withContainers [own, obj, table]
//!   809 strictest [list]                  810 mapShape [shape, m]           811 placedText [shape, m]
//!   812 uprightText [tree: index, shape, m]   813 upsideDownText [tree]    814 unionShapeBox [box|null, shape]
//!   815 worksheetOf [d]                   816 mapBox [m, box]               817 rectShape [x0, y0, x1, y1, m]
//!   818 wrapText [text, width]            819 worksheetText [cell, x0, y0, x1, y1, k, m]
//!   820 viewportBox [d]                   821 viewportPlacement [d]         822 viewportCrop [tree: index, sheet, box]
//!   823 viewportRotation [d]              824 isDesignLayerViewport [tree]  825 dlvpLayerNames [tree]
//!   826 dlvpList [tree]                   827 unionBox [a, b]               828 bothShow [a, b]
//!   829 auxCount [tree]                   830 objectChildren [tree]         831 objectWalk [tree]
//!   832 subtreeEnd [tree]                 833 readStr [d, off]              834 fitStr [d, off]
//!   835 turnOf [d]                        836 insertionOf [d, m]            837 kindOf [type, shapeKind|null]

use rodeo_format::js;
use rodeo_format::wasm::is_to_typescript;
use rodeo_format::{Obj, Value};

use crate::model_layers as L;
use crate::model_plan as P;
use crate::model_sheet as S;
use crate::model_tree::{self as T, Links, Tree, R};
use crate::types::{items, num, Affine, BBox, Pt, Shape};

/// A case's outcome: its value as `[true, value]`, its message as `[false, message]`. A hand-off propagates.
fn outcome(r: R<Value>) -> R<Value> {
    match r {
        Ok(v) => Ok(Value::Arr(vec![Value::Bool(true), v])),
        Err(e) if is_to_typescript(&e) => Err(e),
        Err(e) => Ok(Value::Arr(vec![Value::Bool(false), Value::Str(e)])),
    }
}

fn bytes(v: &Value) -> R<&[u8]> {
    v.as_bytes().ok_or_else(|| "an argument is not bytes".to_string())
}

fn index(v: &Value) -> usize {
    num(v) as usize
}

/// A byte offset a reader is given: a whole number (anything else the TypeScript reads by DataView's own rules, so it
/// hands over), and a negative one is the DataView's RangeError past the start.
fn offset(v: &Value) -> R<usize> {
    let o = num(v);
    if !o.is_finite() || o.fract() != 0.0 {
        return Err(rodeo_format::wasm::to_typescript("an offset that is not a whole number"));
    }
    if o < 0.0 {
        return Err(js::DATAVIEW_OUTSIDE.to_string());
    }
    Ok(o.min(u32::MAX as f64) as usize)
}

fn opt_str(v: &Value) -> Option<String> {
    match v {
        Value::Str(s) => Some(s.clone()),
        _ => None,
    }
}

fn opt_bbox(b: Option<BBox>) -> Value {
    match b {
        Some(b) => b.to_value(),
        None => Value::Null,
    }
}

fn opt_pt(p: Option<Pt>) -> Value {
    match p {
        Some(p) => p.to_value(),
        None => Value::Null,
    }
}

fn opt_shape(s: Option<Shape>) -> Value {
    match s {
        Some(s) => s.to_value(),
        None => Value::Null,
    }
}

fn nums(v: &[f64]) -> Value {
    Value::Nums(v.to_vec())
}

fn pt_list(v: &[Pt]) -> Value {
    Value::Arr(v.iter().map(|p| p.to_value()).collect())
}

fn idx_list(v: &[usize]) -> Value {
    Value::Nums(v.iter().map(|&i| i as f64).collect())
}

/// The records of a tree input, as their bytes.
fn data_of(input: &Value) -> R<Vec<&[u8]>> {
    let recs = input.at(0).as_arr().ok_or_else(|| "the records are not an array".to_string())?;
    recs.iter().map(|r| r.as_bytes().ok_or_else(|| "a record is not bytes".to_string())).collect()
}

/// The holders of a tree input's records (-1 for a top-level record).
fn parents_of(input: &Value) -> Vec<i32> {
    match input.at(1) {
        Value::I32s(p) => p.clone(),
        v => v.nums().unwrap_or_default().iter().map(|&x| x as i32).collect(),
    }
}

/// A list's items as values: a packed list of numbers (a plain number[] crosses as Value::Nums, which `items` does not
/// read) gives each number as a Num, so a case of numbers reads as its arguments.
fn list(v: &Value) -> Vec<Value> {
    match v {
        Value::Nums(n) => n.iter().map(|&x| Value::Num(x)).collect(),
        other => items(other).to_vec(),
    }
}

/// The cases of an operation, as a list.
fn cases(input: &Value, at: usize) -> Vec<Value> {
    list(input.at(at))
}

/// Runs a data-only operation over its cases.
fn data_only(input: &Value, f: impl Fn(&[Value]) -> R<Value>) -> R<Value> {
    let mut out = Vec::new();
    for case in cases(input, 0) {
        out.push(outcome(f(&list(&case)))?);
    }
    Ok(Value::Arr(out))
}

/// Runs a tree operation over its cases; each case is [index, ...args].
fn tree_op(input: &Value, f: impl Fn(&Tree, usize, &[Value]) -> R<Value>) -> R<Value> {
    let links = Links::new(&parents_of(input))?;
    let t = Tree::new(data_of(input)?, &links)?;
    let mut out = Vec::new();
    for case in cases(input, 2) {
        let args = list(&case);
        let i = index(args.first().unwrap_or(&Value::Undefined));
        if i >= t.data.len() {
            out.push(outcome(Err("the record index is outside the drawing".to_string()))?);
            continue;
        }
        out.push(outcome(f(&t, i, args.get(1..).unwrap_or(&[])))?);
    }
    Ok(Value::Arr(out))
}

fn arg(args: &[Value], i: usize) -> &Value {
    args.get(i).unwrap_or(&Value::Undefined)
}

/// The module's operations 780 to 839.
pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        780 => data_only(input, |a| Ok(Value::Num(L::layer_shift(bytes(arg(a, 0))?) as f64))),
        781 => data_only(input, |a| Ok(Value::Num(L::layer_kind_at(bytes(arg(a, 0))?) as f64))),
        782 => data_only(input, |a| Ok(Value::Num(L::layer_name_at(bytes(arg(a, 0))?) as f64))),
        783 => data_only(input, |a| Ok(Value::Num(L::layer_elevation_at(bytes(arg(a, 0))?) as f64))),
        784 => data_only(input, |a| Ok(Value::Num(L::layer_page_at(bytes(arg(a, 0))?) as f64))),
        785 => data_only(input, |a| Ok(L::page_of(bytes(arg(a, 0))?)?.into())),
        786 => data_only(input, |a| Ok(L::view_of(bytes(arg(a, 0))?).into())),
        787 => data_only(input, |a| Ok(Value::Str(L::visibility(num(arg(a, 0))).to_string()))),
        788 => data_only(input, |a| Ok(L::usable_layers(arg(a, 0), num(arg(a, 1))))),
        789 => data_only(input, |a| {
            let texts = T::layer_texts(bytes(arg(a, 0))?);
            Ok(Obj::new()
                .set("name", texts.name.map(Value::Str).unwrap_or(Value::Null))
                .set("title", texts.title)
                .set("end", texts.end.map(Value::Num).unwrap_or(Value::Null))
                .into())
        }),
        790 => data_only(input, |a| Ok(Value::Bool(L::fits(bytes(arg(a, 0))?, num(arg(a, 1)), num(arg(a, 2)))))),
        791 => tree_op(input, |t, i, _| Ok(Value::Num(L::layer_elevation_of(t, i)?))),
        792 => data_only(input, |a| Ok(Value::Bool(L::layer_tail_fits(bytes(arg(a, 0))?, index(arg(a, 1)))))),
        793 => data_only(input, |a| Ok(Value::Bool(L::layer_name_fits(bytes(arg(a, 0))?, index(arg(a, 1)))))),
        794 => data_only(input, |a| Ok(P::placed_bounds(bytes(arg(a, 0))?, num(arg(a, 1)) as u32, &Affine::from_value(arg(a, 2)))?.into())),
        795 => tree_op(input, |t, i, _| Ok(Value::Bool(P::in_solid(t, i)))),
        796 => tree_op(input, |t, i, _| Ok(Value::Str(t.guid(i)))),
        797 => tree_op(input, |t, i, _| Ok(opt_f64s(P::mesh_plan(t, i)?))),
        798 => data_only(input, |a| Ok(nums(&P::instance_placement3(bytes(arg(a, 0))?)?))),
        799 => data_only(input, |a| {
            let outer = placement(arg(a, 0));
            let inner = placement(arg(a, 1));
            Ok(nums(&P::compose_placement3(&outer, &inner)))
        }),
        800 => tree_op(input, |t, i, a| {
            let p = placement(arg(a, 0));
            Ok(match P::placed_mesh_plan(t, i, &p)? {
                Some((lines, upright)) => Obj::new().set("lines", Value::F64s(lines)).set("upright", upright).into(),
                None => Value::Null,
            })
        }),
        801 => tree_op(input, |t, i, a| {
            let place = match arg(a, 0) {
                Value::Undefined | Value::Null => None,
                p => Some(placement(p)),
            };
            Ok(opt_f64s(P::mesh_plan_through(t, i, place.as_ref())?))
        }),
        802 => tree_op(input, |t, i, _| Ok(Value::Bool(P::mesh_shows_in_plan(t, i)?))),
        838 => tree_op(input, |t, i, _| Ok(Value::Bool(P::edges_show_on_layer(t, i)?))),
        803 => tree_op(input, |t, i, _| Ok(Value::Bool(P::draws_plan(t, i)?))),
        804 => tree_op(input, |t, i, _| Ok(opt_shape(P::shape_of(t, i)?))),
        805 => tree_op(input, |t, i, a| {
            let m = Affine::from_value(arg(a, 0));
            let upright = matches!(arg(a, 1), Value::Bool(true));
            Ok(P::placed_shape(t, i, &m, upright)?.unwrap_or(Value::Null))
        }),
        806 => data_only(input, |a| Ok(P::outline_through(&Shape::from_value(arg(a, 0)), &Affine::from_value(arg(a, 1)))?.to_value())),
        807 => data_only(input, |a| {
            let mut info = match arg(a, 0) {
                Value::Obj(kv) => Obj(kv.clone()),
                _ => return Err("hold: the object is not an object".to_string()),
            };
            P::hold(&mut info, arg(a, 1));
            Ok(info.into())
        }),
        808 => data_only(input, |a| {
            let own = opt_str(arg(a, 0));
            let obj = arg(a, 1);
            let class_name = opt_str(obj.get("className")).unwrap_or_default();
            let inclasses: Option<Vec<f64>> = match obj.get("inClasses") {
                Value::Arr(v) => Some(v.iter().map(num).collect()),
                Value::Nums(v) => Some(v.clone()),
                _ => None,
            };
            let table = arg(a, 2);
            let vis = |k: f64| match table.at(k as usize) {
                Value::Str(s) if js::trunc(k) == k && k >= 0.0 => Some(s.clone()),
                _ => None,
            };
            Ok(match P::with_containers(own.as_deref(), &class_name, inclasses.as_deref(), vis) {
                Some(s) => Value::Str(s),
                None => Value::Undefined,
            })
        }),
        809 => data_only(input, |a| {
            let names: Vec<Option<String>> = list(arg(a, 0)).iter().map(opt_str).collect();
            let refs: Vec<Option<&str>> = names.iter().map(|v| v.as_deref()).collect();
            Ok(Value::Str(P::strictest(&refs).to_string()))
        }),
        810 => data_only(input, |a| P::map_shape(arg(a, 0), &Affine::from_value(arg(a, 1)))),
        811 => data_only(input, |a| Ok(P::placed_text(arg(a, 0), &Affine::from_value(arg(a, 1))).into())),
        812 => tree_op(input, |t, i, a| {
            let s = Shape::from_value(arg(a, 0));
            let m = Affine::from_value(arg(a, 1));
            Ok(P::upright_text(arg(a, 0), &s, t, i, &m)?.0.into())
        }),
        813 => tree_op(input, |t, i, _| Ok(opt_pt(P::upside_down_text(t, i)?))),
        814 => data_only(input, |a| {
            let b = match arg(a, 0) {
                Value::Undefined | Value::Null => None,
                v => Some(BBox::from_value(v)),
            };
            Ok(opt_bbox(P::union_shape_box(b, &Shape::from_value(arg(a, 1)))?))
        }),
        815 => data_only(input, |a| Ok(S::worksheet_of(bytes(arg(a, 0))?)?.into())),
        816 => data_only(input, |a| Ok(opt_bbox(S::map_box(&Affine::from_value(arg(a, 0)), &BBox::from_value(arg(a, 1)))))),
        817 => data_only(input, |a| {
            let s = S::rect_shape(num(arg(a, 0)), num(arg(a, 1)), num(arg(a, 2)), num(arg(a, 3)), &Affine::from_value(arg(a, 4)));
            Ok(s.to_value())
        }),
        818 => data_only(input, |a| {
            let text = opt_str(arg(a, 0)).unwrap_or_default();
            Ok(Value::Arr(S::wrap_text(&text, num(arg(a, 1))).into_iter().map(Value::Str).collect()))
        }),
        819 => data_only(input, |a| {
            let s = S::worksheet_text(
                arg(a, 0),
                num(arg(a, 1)),
                num(arg(a, 2)),
                num(arg(a, 3)),
                num(arg(a, 4)),
                num(arg(a, 5)),
                &Affine::from_value(arg(a, 6)),
            );
            Ok(s.to_value())
        }),
        820 => data_only(input, |a| Ok(opt_bbox(S::viewport_box(bytes(arg(a, 0))?)?))),
        821 => data_only(input, |a| {
            Ok(match S::viewport_placement(bytes(arg(a, 0))?)? {
                Some(p) => Obj::new().set("m", p.m.to_value()).set("sheet", p.sheet.to_value()).set("clip", p.clip.to_value()).into(),
                None => Value::Null,
            })
        }),
        822 => tree_op(input, |t, i, a| {
            let sheet = Affine::from_value(arg(a, 0));
            let bx = BBox::from_value(arg(a, 1));
            Ok(match S::viewport_crop(t, i, &sheet, &bx)? {
                S::Crop::Box(b) => b.to_value(),
                S::Crop::Outline { x0, y0, x1, y1, outline } => Obj::new()
                    .set("x0", x0)
                    .set("y0", y0)
                    .set("x1", x1)
                    .set("y1", y1)
                    .set("outline", pt_list(&outline))
                    .into(),
            })
        }),
        823 => data_only(input, |a| Ok(S::viewport_rotation(bytes(arg(a, 0))?)?.to_value())),
        824 => tree_op(input, |t, i, _| Ok(Value::Bool(S::is_design_layer_viewport(t, i)))),
        825 => tree_op(input, |t, i, _| Ok(Value::Nums(S::dlvp_layer_names(t, i)?.iter().map(|&n| n as f64).collect()))),
        826 => tree_op(input, |t, i, _| {
            let (layers, classes) = S::dlvp_list(t, i)?;
            let map = |v: &[(u32, i16)]| Value::Map(v.iter().map(|&(k, x)| (Value::Num(k as f64), Value::Num(x as f64))).collect());
            Ok(Obj::new().set("layers", map(&layers)).set("classes", map(&classes)).into())
        }),
        827 => data_only(input, |a| Ok(S::union_box(&BBox::from_value(arg(a, 0)), &BBox::from_value(arg(a, 1))).to_value())),
        828 => data_only(input, |a| {
            let x = opt_str(arg(a, 0)).unwrap_or_default();
            let y = opt_str(arg(a, 1)).unwrap_or_default();
            Ok(Value::Str(S::both_show(&x, &y).to_string()))
        }),
        829 => tree_op(input, |t, i, _| Ok(Value::Num(T::aux_count(t, i) as f64))),
        830 => tree_op(input, |t, i, _| Ok(idx_list(&T::object_children(t, i)))),
        831 => tree_op(input, |t, i, _| Ok(idx_list(&T::object_walk(t, i)))),
        832 => tree_op(input, |t, i, _| Ok(Value::Num(T::subtree_end(t, i) as f64))),
        833 => data_only(input, |a| {
            let off = offset(arg(a, 1))?;
            let (s, end) = T::read_str(bytes(arg(a, 0))?, off)?;
            Ok(Value::Arr(vec![Value::Str(s), Value::Num(end)]))
        }),
        834 => data_only(input, |a| {
            let o = num(arg(a, 1));
            if o < 0.0 {
                // fitStr: an offset before the record is no string
                return Ok(Value::Null);
            }
            Ok(match T::fit_str(bytes(arg(a, 0))?, offset(arg(a, 1))?) {
                Some((s, end)) => Value::Arr(vec![Value::Str(s), Value::Num(end)]),
                None => Value::Null,
            })
        }),
        835 => data_only(input, |a| Ok(Value::Num(T::turn_of(bytes(arg(a, 0))?)?))),
        836 => data_only(input, |a| Ok(T::insertion_of(bytes(arg(a, 0))?, &Affine::from_value(arg(a, 1)))?.to_value())),
        837 => data_only(input, |a| {
            let shape_kind = opt_str(arg(a, 1));
            Ok(Value::Str(T::kind_of(num(arg(a, 0)) as u32, shape_kind.as_deref())))
        }),
        _ => Err(format!("no model operation {op}")),
    }
}

/// A 12-number placement from a list (missing numbers read as NaN, as JavaScript does).
fn placement(v: &Value) -> P::Placement3 {
    let mut out = [f64::NAN; 12];
    let list = v.nums().unwrap_or_else(|| items(v).iter().map(num).collect());
    for (slot, x) in out.iter_mut().zip(list) {
        *slot = x;
    }
    out
}

fn opt_f64s(v: Option<Vec<f64>>) -> Value {
    match v {
        Some(lines) => Value::F64s(lines),
        None => Value::Null,
    }
}
