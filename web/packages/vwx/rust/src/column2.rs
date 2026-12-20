//! column2.ts in Rust (ops 1403 and 1404): column2Params, a Column2 object's parameters read from its fields, and
//! column2Solid, its base, shaft and capital as closed boxes (twelve triangles each, nine f32s per triangle).
//!
//!   1403 column2Params(fields) -> { overallHeight, shaftWidth, shaftDepth, base, capital } | null
//!   1404 column2Solid(p)       -> Float32Array | null
//!
//! The fields are read as the TypeScript reads them: the first field with each name, a number only when finite, a flag only
//! when it is `true`, text only when it is a string. A non-object field, and a parameter that is not the type the solid
//! takes, go to the TypeScript.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

/// The field named `name`'s value (the first such field), or undefined. A non-object field stops with a hand-over.
fn field_value<'a>(fields: &'a [Value], name: &str) -> R<&'a Value> {
    for f in fields {
        if !matches!(f, Value::Obj(_)) {
            return Err(to_typescript("a field that is not an object"));
        }
        if matches!(f.get("name"), Value::Str(s) if s == name) {
            return Ok(f.get("value"));
        }
    }
    Ok(&Value::Undefined)
}

fn num(fields: &[Value], name: &str) -> R<Option<f64>> {
    Ok(match field_value(fields, name)? {
        Value::Num(n) if n.is_finite() => Some(*n),
        _ => None,
    })
}

fn flag(fields: &[Value], name: &str) -> R<bool> {
    Ok(matches!(field_value(fields, name)?, Value::Bool(true)))
}

fn text(fields: &[Value], name: &str) -> R<Option<String>> {
    Ok(match field_value(fields, name)? {
        Value::Str(s) => Some(s.clone()),
        _ => None,
    })
}

fn is_shape(t: &Option<String>) -> bool {
    matches!(t.as_deref(), Some("Rectangular") | Some("Square"))
}

/// A block's size: Off (null), Bad (undefined: the whole column is refused), or its three sizes.
enum Block {
    Off,
    Bad,
    Size(f64, f64, f64),
}

fn block(fields: &[Value], on: &str, w: &str, d: &str, h: &str, kind: &str) -> R<Block> {
    if !flag(fields, on)? {
        return Ok(Block::Off);
    }
    if !is_shape(&text(fields, kind)?) {
        return Ok(Block::Bad);
    }
    let width = num(fields, w)?;
    let depth = num(fields, d)?;
    let height = num(fields, h)?;
    Ok(match (width, depth, height) {
        (Some(w), Some(d), Some(h)) => Block::Size(w, d, h),
        _ => Block::Bad,
    })
}

fn params(input: &Value) -> R<Value> {
    let fields = input.at(0).as_arr().ok_or_else(|| to_typescript("fields that are not a list"))?;
    let overall_height = num(fields, "OA Height")?;
    let shaft_width = num(fields, "Shaft Width")?;
    let shaft_depth = num(fields, "Shaft Depth")?;
    let (Some(overall_height), Some(shaft_width), Some(shaft_depth)) = (overall_height, shaft_width, shaft_depth) else {
        return Ok(Value::Null);
    };
    if !is_shape(&text(fields, "ShaftType")?) {
        return Ok(Value::Null);
    }
    let base = block(fields, "Use Base", "Base Width", "Base Depth", "Base Height", "BaseType")?;
    let capital = block(fields, "Use Capital", "Capital Width", "Capital Depth", "Capital Height", "CapitalType")?;
    if matches!(base, Block::Bad) || matches!(capital, Block::Bad) {
        return Ok(Value::Null);
    }
    let sized = |b: Block| -> Value {
        match b {
            Block::Size(width, depth, height) => Obj::new()
                .set("width", Value::Num(width))
                .set("depth", Value::Num(depth))
                .set("height", Value::Num(height))
                .into(),
            _ => Value::Null,
        }
    };
    Ok(Obj::new()
        .set("overallHeight", Value::Num(overall_height))
        .set("shaftWidth", Value::Num(shaft_width))
        .set("shaftDepth", Value::Num(shaft_depth))
        .set("base", sized(base))
        .set("capital", sized(capital))
        .into())
}

/// A number member of the parameters object (anything else goes to the TypeScript).
fn member(p: &Value, key: &str) -> R<f64> {
    match p.get(key) {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a parameter that is not a number")),
    }
}

/// A block member of the parameters object: null or missing (no block), or an object with three numbers.
fn block_of(p: &Value, key: &str) -> R<Option<(f64, f64, f64)>> {
    match p.get(key) {
        Value::Undefined | Value::Null => Ok(None),
        b @ Value::Obj(_) => Ok(Some((member(b, "width")?, member(b, "depth")?, member(b, "height")?))),
        _ => Err(to_typescript("a block that is not an object")),
    }
}

/// box(x0, x1, y0, y1, z0, z1): the twelve triangles of an axis-aligned block, in the TypeScript's order.
fn box_into(x0: f64, x1: f64, y0: f64, y1: f64, z0: f64, z1: f64, out: &mut Vec<f64>) {
    let mut quad = |a: [f64; 3], b: [f64; 3], c: [f64; 3], d: [f64; 3]| {
        for v in [a, b, c, a, c, d] {
            out.extend_from_slice(&v);
        }
    };
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); // top
    quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]); // bottom
    quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]); // +x
    quad([x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]); // -x
    quad([x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]); // +y
    quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]); // -y
}

fn solid(input: &Value) -> R<Value> {
    let p = input.at(0);
    if !matches!(p, Value::Obj(_)) {
        return Err(to_typescript("parameters that are not an object"));
    }
    let base = block_of(p, "base")?;
    let capital = block_of(p, "capital")?;
    let cap_h = capital.map(|c| c.2).unwrap_or(0.0);
    let base_h = base.map(|b| b.2).unwrap_or(0.0);
    let overall = member(p, "overallHeight")?;
    let shaft_width = member(p, "shaftWidth")?;
    let shaft_depth = member(p, "shaftDepth")?;
    let shaft_top = overall - cap_h;
    if overall <= 0.0 || shaft_top <= base_h || shaft_width <= 0.0 || shaft_depth <= 0.0 {
        return Ok(Value::Null);
    }
    let mut out: Vec<f64> = Vec::new();
    let hw = shaft_width / 2.0;
    let hd = shaft_depth / 2.0;
    if let Some((bw, bd, bh)) = base {
        box_into(-bw / 2.0, bw / 2.0, -bd / 2.0, bd / 2.0, 0.0, bh, &mut out);
    }
    box_into(-hw, hw, -hd, hd, base_h, shaft_top, &mut out);
    if let Some((cw, cd, _)) = capital {
        box_into(-cw / 2.0, cw / 2.0, -cd / 2.0, cd / 2.0, shaft_top, overall, &mut out);
    }
    Ok(Value::F32s(out.iter().map(|&v| v as f32).collect()))
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1403 => params(input),
        1404 => solid(input),
        _ => Err(format!("no operation {op}")),
    }
}
