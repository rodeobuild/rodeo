//! holes.ts's `isHoleOf`, `holesOf` and `childrenByParent`. They take the objects themselves (ObjectInfo values), so each
//! reads the fields the TypeScript reads and hands back the objects it was given, unchanged: a hole, a list of holes, or
//! a Map from a parent's id to its children, in the order the objects were given.

use crate::types::{field, items, truthy};
use rodeo_format::Value;

/// A polyline or polygon of at least three points: the shape a hole can be (`shape` is the object's shape value).
fn is_hole_shape(shape: &Value) -> bool {
    if !truthy(shape) {
        return false;
    }
    let kind = field(shape, "kind");
    if !matches!(kind, Value::Str(k) if k == "polyline" || k == "polygon") {
        return false;
    }
    items(field(shape, "points")).len() >= 3
}

/// isHoleOf: whether `obj` is a hole of `parent` (null when it has none): the parent is a polyline and `obj` a polyline
/// or polygon of at least three points.
pub fn is_hole_of(obj: &Value, parent: &Value) -> bool {
    // parent?.kind: no parent (null or undefined) has no kind
    let parent_is_polyline = match parent {
        Value::Undefined | Value::Null => false,
        _ => matches!(field(parent, "kind"), Value::Str(k) if k == "polyline"),
    };
    parent_is_polyline && is_hole_shape(field(obj, "shape"))
}

/// holesOf: the holes among a polyline's child objects, in the order they are stored; none for a parent that is not a
/// polyline or for no children.
pub fn holes_of(parent: &Value, children: &Value) -> Vec<Value> {
    if !matches!(field(parent, "kind"), Value::Str(k) if k == "polyline") || matches!(children, Value::Undefined | Value::Null) {
        return Vec::new();
    }
    items(children).iter().filter(|c| is_hole_shape(field(c, "shape"))).cloned().collect()
}

/// SameValueZero, the equality a Map's keys go by: NaN is itself, -0 is 0, and anything else by value.
fn same_value_zero(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Num(x), Value::Num(y)) => x == y || (x.is_nan() && y.is_nan()),
        _ => a == b,
    }
}

/// childrenByParent: child objects grouped by their parent's id, in the order the objects are given (an object with no
/// parent, parentId null, is left out). A Map from each id to its objects.
pub fn children_by_parent(objects: &Value) -> Value {
    let mut out: Vec<(Value, Value)> = Vec::new();
    for o in items(objects) {
        let parent = field(o, "parentId");
        if matches!(parent, Value::Null) {
            continue;
        }
        match out.iter().position(|(k, _)| same_value_zero(k, parent)) {
            Some(i) => {
                if let Value::Arr(list) = &mut out[i].1 {
                    list.push(o.clone());
                }
            }
            None => out.push((parent.clone(), Value::Arr(vec![o.clone()]))),
        }
    }
    Value::Map(out)
}
