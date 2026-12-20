//! What a caller passes in for allplanModel and categoryOf: the drawing object readAllplan returns (read.ts's
//! AllplanDrawing), read back into the structs the model is built from. Only the fields the model reads are taken, the
//! rest are left at their defaults. A value of another shape, a field the TypeScript would read and find missing, or an
//! index past its list hands the input to the TypeScript (`to_typescript`), which then does what it does, so an odd
//! drawing gives the same result or the same error either way.

use crate::read::{Arc, Body, Drawing, Element, Found, Line, Macro, Placed, Placement, Text};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

fn hand<T>(why: &str) -> R<T> {
    Err(to_typescript(why))
}

/// A field the TypeScript reads: the value must be an object with it. `null` is a value; a missing field hands over.
fn need<'a>(v: &'a Value, key: &str) -> R<&'a Value> {
    match opt(v, key)? {
        Value::Undefined => hand("a field is missing"),
        x => Ok(x),
    }
}

/// A field that may be missing: `undefined` when it is (the TypeScript's falsy case, which the caller decides).
fn opt<'a>(v: &'a Value, key: &str) -> R<&'a Value> {
    match v {
        Value::Obj(_) => Ok(v.get(key)),
        _ => hand("not an object"),
    }
}

fn num(v: &Value) -> R<f64> {
    match v {
        Value::Num(x) => Ok(*x),
        _ => hand("not a number"),
    }
}

fn string(v: &Value) -> R<String> {
    match v {
        Value::Str(s) => Ok(s.clone()),
        _ => hand("not a string"),
    }
}

fn flag(v: &Value) -> R<bool> {
    match v {
        Value::Bool(b) => Ok(*b),
        _ => hand("not a boolean"),
    }
}

/// An integer from 0 to `max` (an index, a count, a colour number, a macro number).
fn index(v: &Value, max: f64) -> R<usize> {
    let x = num(v)?;
    if x.fract() == 0.0 && x >= 0.0 && x <= max {
        Ok(x as usize)
    } else {
        hand("not an integer in range")
    }
}

/// An array of objects (or of anything else the caller reads one by one).
fn list(v: &Value) -> R<Vec<&Value>> {
    match v {
        Value::Arr(items) => Ok(items.iter().collect()),
        _ => hand("not an array"),
    }
}

/// A number list: `number[]` (packed as Nums) or an array whose items are all numbers.
fn nums(v: &Value) -> R<Vec<f64>> {
    match v {
        Value::Nums(a) => Ok(a.clone()),
        Value::Arr(items) => items.iter().map(num).collect(),
        _ => hand("not a list of numbers"),
    }
}

fn point(v: &Value) -> R<[f64; 2]> {
    let a = nums(v)?;
    if a.len() == 2 {
        Ok([a[0], a[1]])
    } else {
        hand("not a point")
    }
}

/// A count, which the model adds into the drawing's skipped totals.
fn count(v: &Value) -> R<usize> {
    index(v, u32::MAX as f64)
}

/// An element's type code `[group, subtype]` as the model holds it (bytes), or none for null and undefined.
fn type_code(v: &Value) -> R<Option<(u8, u8)>> {
    if matches!(v, Value::Null | Value::Undefined) {
        return Ok(None);
    }
    let a = nums(v)?;
    if a.len() != 2 {
        return hand("a type code of other than two");
    }
    let byte = |x: f64| -> R<u8> {
        if x.fract() == 0.0 && (0.0..=255.0).contains(&x) {
            Ok(x as u8)
        } else {
            hand("a type code past a byte")
        }
    };
    Ok(Some((byte(a[0])?, byte(a[1])?)))
}

fn body(v: &Value, elements: usize, linked: bool) -> R<Body> {
    // a macro's body is not linked to an element in the model; a body of the drawing is, by index
    let element = if linked {
        match need(v, "element")? {
            Value::Null => None,
            x => Some(index(x, elements as f64 - 1.0)?),
        }
    } else {
        None
    };
    let faces = list(need(v, "faces")?)?.into_iter().map(nums).collect::<R<Vec<_>>>()?;
    Ok(Body {
        offset: 0,
        record_type: 0,
        form: 0,
        kind: 0,
        open: false,
        auxiliary: flag(need(v, "auxiliary")?)?,
        key: (0, 0),
        element,
        color_number: index(need(v, "colorNumber")?, 65535.0)? as u16,
        faces,
        triangles: 0,
        bbox: None,
    })
}

fn element(v: &Value) -> R<Element> {
    Ok(Element {
        offset: 0,
        class: 0,
        name: string(need(v, "name")?)?,
        quantities: [0.0; 5],
        type_code: type_code(opt(v, "typeCode")?)?,
    })
}

fn macro_def(v: &Value) -> R<Macro> {
    let number = index(need(v, "number")?, u32::MAX as f64)? as u32;
    let name = string(need(v, "name")?)?;
    let bodies = list(need(v, "bodies")?)?.into_iter().map(|b| body(b, 0, false)).collect::<R<Vec<_>>>()?;
    Ok(Macro { number, name, bodies, triangles: 0 })
}

fn placement(v: &Value, macros: usize) -> R<Placement> {
    let name = string(need(v, "name")?)?;
    let matrix = nums(need(v, "matrix")?)?;
    let placed = match need(v, "placed")? {
        Value::Str(s) => match s.as_str() {
            "without 3D" => Placed::WithoutThreeD,
            "unknown macro" => Placed::UnknownMacro,
            "unreadable" => Placed::Unreadable,
            "over the triangle limit" => Placed::OverTriangleLimit,
            _ => return hand("a placement text that isn't one of the four"),
        },
        p @ Value::Obj(_) => Placed::Macro(index(need(p, "macro")?, macros as f64 - 1.0)?),
        _ => return hand("a placement that is neither text nor an object"),
    };
    Ok(Placement { offset: 0, number: 0, name, matrix, placed })
}

fn line(v: &Value) -> R<Line> {
    let points = list(need(v, "points")?)?.into_iter().map(point).collect::<R<Vec<_>>>()?;
    Ok(Line { class: 0, key: (0, 0), points })
}

fn arc(v: &Value) -> R<Arc> {
    Ok(Arc {
        key: (0, 0),
        center: point(need(v, "center")?)?,
        radius: num(need(v, "radius")?)?,
        start_angle: num(need(v, "startAngle")?)?,
    })
}

fn text(v: &Value) -> R<Text> {
    let frame = need(v, "frame")?;
    let at = point(need(v, "at")?)?;
    let frame = [
        num(need(frame, "x0")?)?,
        num(need(frame, "y0")?)?,
        num(need(frame, "x1")?)?,
        num(need(frame, "y1")?)?,
    ];
    // the model only asks whether the size is null (`t.size !== null`), so a size is kept as a number
    let size = match need(v, "size")? {
        Value::Null => None,
        x => Some(num(x)?),
    };
    Ok(Text { key: (0, 0), at, frame, text: string(need(v, "text")?)?, size, char_width: None, found: Found::Scan })
}

/// A drawing object (readAllplan's AllplanDrawing, or one made up the same way) as the model reads it.
pub fn drawing(v: &Value) -> R<Drawing> {
    let elements = list(need(v, "elements")?)?.into_iter().map(element).collect::<R<Vec<_>>>()?;
    let macros = list(need(v, "macros")?)?.into_iter().map(macro_def).collect::<R<Vec<_>>>()?;
    let placements = list(need(v, "placements")?)?
        .into_iter()
        .map(|p| placement(p, macros.len()))
        .collect::<R<Vec<_>>>()?;
    let bodies = list(need(v, "bodies")?)?
        .into_iter()
        .map(|b| body(b, elements.len(), true))
        .collect::<R<Vec<_>>>()?;
    let lines = list(need(v, "lines")?)?.into_iter().map(line).collect::<R<Vec<_>>>()?;
    let arcs = list(need(v, "arcs")?)?.into_iter().map(arc).collect::<R<Vec<_>>>()?;
    let texts = list(need(v, "texts")?)?.into_iter().map(text).collect::<R<Vec<_>>>()?;
    Ok(Drawing {
        name: string(need(v, "name")?)?,
        version: 0,
        pages: 0,
        bodies,
        elements,
        macros,
        placements,
        lines,
        arcs,
        texts,
        arcs_unreadable: count(need(v, "arcsUnreadable")?)?,
        texts_unreadable: count(need(v, "textsUnreadable")?)?,
        arcs_with_3d: 0,
        texts_with_3d: 0,
        lines_with_3d: 0,
        lines_unreadable: count(need(v, "linesUnreadable")?)?,
        macro_copies: 0,
        skipped_clip: count(need(v, "skippedClip")?)?,
        skipped_no_faces: count(need(v, "skippedNoFaces")?)?,
        skipped_unreadable: count(need(v, "skippedUnreadable")?)?,
    })
}

/// categoryOf(drawing, body): the category of the body's element type, read from the element it links to (the rest of
/// the drawing is not read).
pub fn category_of(drawing: &Value, body: &Value) -> R<&'static str> {
    let index_of_element = match need(body, "element")? {
        Value::Null => return Ok("Other"),
        x => x,
    };
    let elements = list(need(drawing, "elements")?)?;
    let i = index(index_of_element, elements.len() as f64 - 1.0)?;
    let code = opt(elements[i], "typeCode")?;
    if matches!(code, Value::Null | Value::Undefined) {
        return Ok("Other");
    }
    let pair = nums(code)?;
    if pair.len() != 2 {
        return hand("a type code of other than two");
    }
    let key = (js::to_int32(pair[0]) << 8) | js::to_int32(pair[1]);
    Ok(crate::model::element_type_key(key).map_or("Other", |e| e.1))
}

/// elementType(group, subtype) for any arguments a JavaScript call might pass: numbers, or what ToNumber makes of them.
pub fn element_type(group: &Value, subtype: &Value) -> R<Value> {
    let key = (js::to_int32(js_number(group)?) << 8) | js::to_int32(js_number(subtype)?);
    Ok(match crate::model::element_type_key(key) {
        Some((label, category)) => Value::Arr(vec![Value::Str(label.to_string()), Value::Str(category.to_string())]),
        None => Value::Undefined,
    })
}

/// ToNumber of a primitive argument; an object or an array (whose ToPrimitive is a call) hands over.
fn js_number(v: &Value) -> R<f64> {
    match v {
        Value::Num(x) => Ok(*x),
        Value::Undefined => Ok(f64::NAN),
        Value::Null => Ok(0.0),
        Value::Bool(b) => Ok(if *b { 1.0 } else { 0.0 }),
        Value::Str(s) => Ok(js::to_number(s)),
        _ => hand("an argument that is not a primitive"),
    }
}
