//! build.ts's other elements in Rust, one operation each (from 605): slabs and floors (5). Each takes [where, spec, name,
//! base] (the element's name or null, and the name the output gives it when it has none) and gives { used, events }: the
//! fields read, and the events the TypeScript replays onto its output (walls.rs has the events).

use crate::solids::{polygon_of, prism_of, Rd, Unit};
use crate::walls::{lit, Em, Txt};
use rodeo_format::{Obj, Value};

/// out.own(base): the element's own name, or the next of base.
fn own(em: &mut Em, name: Option<&str>, base: &str) -> Txt {
    match name {
        Some(n) => lit(n),
        None => em.next(base),
    }
}

/// The reply: the fields read, and the events.
fn finish(em: Em, rd: &Rd) -> Value {
    let used: Vec<Value> = rd.used.iter().skip(1).map(|k| Value::Str(k.clone())).collect();
    Obj::new().set("used", Value::Arr(used)).set("events", Value::Arr(em.ev)).into()
}

/// The inputs every element here takes: where, spec, the element's name (or null), and the base name.
fn inputs<'a>(input: &'a Value) -> Result<(&'a str, &'a Value, Option<&'a str>, &'a str), String> {
    let wh = input.at(0).as_str().ok_or("the element's name is a string")?;
    let spec = input.at(1);
    let name = input.at(2).as_str();
    let base = input.at(3).as_str().ok_or("the base name is a string")?;
    Ok((wh, spec, name, base))
}

/// buildSlab: a slab (or a floor) of a polygon, its top and thickness.
fn slab(input: &Value) -> Result<Value, String> {
    let (wh, spec, name, base) = inputs(input)?;
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    let outline = polygon_of(&mut rd, "outline")?;
    let top = rd.num("top", Some(0.0), -100_000.0, 100_000.0, Unit::Mm)?;
    let thickness = rd.num("thickness", Some(200.0), 1.0, 10_000.0, Unit::Mm)?;
    let color = rd.color("color", "#cfc8bb")?;
    let shape = prism_of(&outline, top - thickness, top);
    let n = own(&mut em, name, base);
    em.add("Floors", n, &color, shape, None, None);
    Ok(finish(em, &rd))
}

/// The operations of this module: 5 slab(where, spec, name, base).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        5 => slab(input),
        _ => Err(format!("no operation {}", own + 600)),
    }
}
