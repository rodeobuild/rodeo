//! simpleStair.ts in Rust (ops 1401 and 1402): simpleStairParams, a Simple Stair object's parameters read from its fields, and
//! simpleStairSolid, the straight flight's solid as f32 triangles (nine floats each, counter-clockwise from outside).
//!
//!   1401 simpleStairParams(fields) -> { width, floorHeight, tread, risers, maxRiser, config } | null
//!   1402 simpleStairSolid(p)       -> Float32Array | null
//!
//! The fields are read as the TypeScript reads them: the first field with each name, a number only when finite, NumTreads as
//! text read by parseInt in radix 10. Anything the TypeScript would read as a non-object, or a parameter that is not the
//! type it takes, goes to the TypeScript. The solid's arithmetic is the TypeScript's, step for step, and the loops run on
//! f64 counters as JavaScript's `k <= steps` does.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Obj, Value};

type R<T> = Result<T, String>;

/// The field named `name`'s value (the first such field), or undefined.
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

/// A number field's value when it is a finite number, else None.
fn finite_num(v: &Value) -> Option<f64> {
    match v {
        Value::Num(n) if n.is_finite() => Some(*n),
        _ => None,
    }
}

fn params(input: &Value) -> R<Value> {
    let fields = input.at(0).as_arr().ok_or_else(|| to_typescript("fields that are not a list"))?;
    let width = finite_num(field_value(fields, "Width")?);
    let floor_height = finite_num(field_value(fields, "Flr Flr Height")?);
    let tread = finite_num(field_value(fields, "Tread")?);
    let max_riser = finite_num(field_value(fields, "Max Riser")?);
    let config = field_value(fields, "Config")?;
    let num_treads = field_value(fields, "NumTreads")?;
    let risers = match num_treads {
        Value::Str(s) => js::parse_int(s, 10),
        _ => f64::NAN,
    };
    let (Some(width), Some(floor_height), Some(tread), Some(max_riser)) = (width, floor_height, tread, max_riser) else {
        return Ok(Value::Null);
    };
    let Value::Str(config) = config else {
        return Ok(Value::Null);
    };
    if !risers.is_finite() || risers < 1.0 {
        return Ok(Value::Null);
    }
    Ok(Obj::new()
        .set("width", Value::Num(width))
        .set("floorHeight", Value::Num(floor_height))
        .set("tread", Value::Num(tread))
        .set("risers", Value::Num(risers))
        .set("maxRiser", Value::Num(max_riser))
        .set("config", Value::Str(config.clone()))
        .into())
}

/// A number member of the parameters object (the TypeScript reads it as a number; anything else goes to the TypeScript).
fn member(p: &Value, key: &str) -> R<f64> {
    match p.get(key) {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a parameter that is not a number")),
    }
}

/// Pushes a quad as two triangles, corners given counter-clockwise seen from the outside: (a, b, c) and (a, c, d).
fn quad(tris: &mut Vec<f64>, a: [f64; 3], b: [f64; 3], c: [f64; 3], d: [f64; 3]) {
    tris.extend_from_slice(&a);
    tris.extend_from_slice(&b);
    tris.extend_from_slice(&c);
    tris.extend_from_slice(&a);
    tris.extend_from_slice(&c);
    tris.extend_from_slice(&d);
}

/// simpleStairSolid(p): the stepped flight, closed, in the object's frame. Null for a configuration it does not draw, or for
/// sizes that do not make a flight.
fn solid(input: &Value) -> R<Value> {
    let p = input.at(0);
    if !matches!(p, Value::Obj(_)) {
        return Err(to_typescript("parameters that are not an object"));
    }
    let config = match p.get("config") {
        Value::Str(s) => s.as_str(),
        _ => return Err(to_typescript("a config that is not a string")),
    };
    let width = member(p, "width")?;
    let floor_height = member(p, "floorHeight")?;
    let tread = member(p, "tread")?;
    let risers = member(p, "risers")?;
    if config != "Straight" || width <= 0.0 || tread <= 0.0 || floor_height <= 0.0 || risers < 2.0 {
        return Ok(Value::Null);
    }
    let rise = floor_height / risers;
    let steps = risers - 1.0;
    let w = width;
    let mut tris: Vec<f64> = Vec::new();
    // y runs from -width (the far side) to 0 (the line the stair is drawn from)
    let y0 = -w;
    let y1 = 0.0;
    // the top of each step: step k (1-based) runs from x=(k-1)*tread to k*tread at height k*rise
    let mut k = 1.0f64;
    while k <= steps {
        let x0 = (k - 1.0) * tread;
        let x1 = k * tread;
        let z = k * rise;
        quad(&mut tris, [x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]);
        k += 1.0;
    }
    // risers: the vertical face at each step's front (k = 1 is the flight's first, at x = 0)
    let mut k = 1.0f64;
    while k <= steps {
        let x = (k - 1.0) * tread;
        let z_lo = (k - 1.0) * rise;
        let z_hi = k * rise;
        quad(&mut tris, [x, y0, z_lo], [x, y0, z_hi], [x, y1, z_hi], [x, y1, z_lo]);
        k += 1.0;
    }
    // the top riser's face at the end of the flight, from the bottom to the last step
    let x_end = steps * tread;
    quad(&mut tris, [x_end, y0, 0.0], [x_end, y1, 0.0], [x_end, y1, steps * rise], [x_end, y0, steps * rise]);
    // sides: the stepped profile, at y = y1 (outward +y) and y = y0 (outward -y)
    for (y, outward) in [(y1, 1.0f64), (y0, -1.0)] {
        let mut k = 1.0f64;
        while k <= steps {
            let x0 = (k - 1.0) * tread;
            let x1 = k * tread;
            let z = k * rise;
            let a = [x0, y, 0.0];
            let b = [x1, y, 0.0];
            let c = [x1, y, z];
            let d = [x0, y, z];
            if outward > 0.0 {
                quad(&mut tris, a, d, c, b);
            } else {
                quad(&mut tris, a, b, c, d);
            }
            k += 1.0;
        }
    }
    // the floor under the flight
    quad(&mut tris, [0.0, y0, 0.0], [0.0, y1, 0.0], [x_end, y1, 0.0], [x_end, y0, 0.0]);
    Ok(Value::F32s(tris.iter().map(|&v| v as f32).collect()))
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1401 => params(input),
        1402 => solid(input),
        _ => Err(format!("no operation {op}")),
    }
}
