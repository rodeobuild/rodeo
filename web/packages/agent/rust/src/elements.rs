//! build.ts's other elements in Rust, one operation each (from 605): slabs and floors (5). Each takes [where, spec, name,
//! base] (the element's name or null, and the name the output gives it when it has none) and gives { used, events }: the
//! fields read, and the events the TypeScript replays onto its output (walls.rs has the events).

use crate::build::P;
use crate::solids::{polygon_of, prism_of, Rd, Unit};
use crate::walls::{door_in, lit, padd, pdist, pdot, pleft, pmul, pp, psub, punit, window_in, Em, Frame, Hole, Txt};
use rodeo_format::js;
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

/// build.ts's toward(deg): the unit direction a compass angle points to (degrees, as the TypeScript reads them).
fn toward(deg: f64) -> P {
    let r = (deg * std::f64::consts::PI) / 180.0;
    pp(js::cos(r), js::sin(r))
}

/// buildOpening: a standalone window or door, placed by at and facing (or angle), or by a and b.
fn opening(input: &Value) -> Result<Value, String> {
    let (wh, spec, name, base_name) = inputs(input)?;
    let door = base_name == "Door";
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    let base = rd.num("base", Some(0.0), -100_000.0, 100_000.0, Unit::Mm)?;
    let t = rd.num("wallThickness", Some(300.0), 20.0, 3000.0, Unit::Mm)?;
    let line = rd.pick("line", &["outer", "centre", "center"], "outer")?;
    let h = rd.num("height", Some(if door { 2100.0 } else { 1200.0 }), 100.0, 50_000.0, Unit::Mm)?;
    let sill = rd.num("sill", Some(if door { 0.0 } else { 900.0 }), 0.0, 50_000.0, Unit::Mm)?;
    let mut mid: P;
    let n_out: P;
    let w: f64;
    if rd.has("a") || rd.has("b") {
        let a = rd.pt("a")?;
        let b = rd.pt("b")?;
        if pdist(a, b) < 100.0 {
            return Err(rd.fail("a and b must be at least 100 apart"));
        }
        let d = punit(psub(b, a));
        let mut no = pp(d.y, -d.x);
        if rd.has("facing") && pdot(toward(rd.num("facing", Some(0.0), -360.0, 360.0, Unit::Deg)?), no) < 0.0 {
            no = pmul(no, -1.0);
        }
        n_out = no;
        mid = pmul(padd(a, b), 0.5);
        w = rd.num("width", Some(pdist(a, b)), 100.0, 50_000.0, Unit::Mm)?;
    } else if rd.has("at") {
        mid = rd.pt("at")?;
        n_out = if rd.has("facing") {
            toward(rd.num("facing", Some(0.0), -360.0, 360.0, Unit::Deg)?)
        } else if rd.has("angle") {
            let d = toward(rd.num("angle", Some(0.0), -360.0, 360.0, Unit::Deg)?);
            pp(d.y, -d.x)
        } else {
            return Err(rd.fail("needs facing (the direction it faces out) with at"));
        };
        w = rd.num("width", Some(if door { 900.0 } else { 1000.0 }), 100.0, 50_000.0, Unit::Mm)?;
    } else {
        return Err(rd.fail("needs at and facing, or a and b, to place it"));
    }
    if line != "outer" {
        mid = padd(mid, pmul(n_out, t / 2.0));
    }
    let label = own(&mut em, name, base_name);
    let hole = Hole { f: Frame { o: mid, s: pleft(n_out), n: n_out, z: base + sill }, w, h, t, horn: 150.0, above: 150.0, label };
    if door {
        door_in(&mut rd, &hole, &mut em)?;
    } else {
        window_in(&mut rd, &hole, &mut em)?;
    }
    Ok(finish(em, &rd))
}

/// The operations of this module: 5 slab(where, spec, name, base), 6 opening(where, spec, name, "Door" or "Window").
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        5 => slab(input),
        6 => opening(input),
        _ => Err(format!("no operation {}", own + 600)),
    }
}
