//! build.ts's other elements in Rust, one operation each (from 605): slabs and floors (5). Each takes [where, spec, name,
//! base] (the element's name or null, and the name the output gives it when it has none) and gives { used, events }: the
//! fields read, and the events the TypeScript replays onto its output (walls.rs has the events).

use crate::build::{circle, is_num, is_simple, nums_n, signed_area, P};
use crate::solids::{fmt, polygon_of, prism_of, rect_around, Rd, Unit};
use crate::walls::{door_in, fbox, lit, meet, padd, pdist, pdot, pleft, pmul, pp, psub, punit, tx, window_in, Em, Frame, Hole, Txt};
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

/// buildSteps: a flight of steps (boxes one above another), from a point, turning by an angle.
fn steps(input: &Value) -> Result<Value, String> {
    let (wh, spec, name, base_name) = inputs(input)?;
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    let at = rd.pt("at")?;
    let angle = rd.num("angle", Some(90.0), -360.0, 360.0, Unit::Deg)?;
    let width = rd.num("width", Some(1000.0), 100.0, 50_000.0, Unit::Mm)?;
    let count = rd.int("count", 3.0, 1.0, 60.0)? as usize;
    let rise = rd.num("rise", Some(170.0), 10.0, 1000.0, Unit::Mm)?;
    let going = rd.num("going", Some(280.0), 50.0, 3000.0, Unit::Mm)?;
    let base = rd.num("base", Some(0.0), -100_000.0, 100_000.0, Unit::Mm)?;
    let landing = rd.num("landing", Some(0.0), 0.0, 20_000.0, Unit::Mm)?;
    let color = rd.color("color", "#bdb5a6")?;
    let label = own(&mut em, name, base_name);
    let g = em.group(&label);
    let d = toward(angle);
    let f = Frame { o: at, s: pp(d.y, -d.x), n: d, z: base };
    for i in 0..count {
        let fi = i as f64;
        let deep = if i == count - 1 && landing > 0.0 { landing } else { going };
        let shape = fbox(&f, -width / 2.0, width / 2.0, fi * going, fi * going + deep, 0.0, (fi + 1.0) * rise);
        em.add("Steps", tx(&[label.clone(), lit(&format!(" step {}", i + 1))]), &color, shape, Some(&g), None);
    }
    Ok(finish(em, &rd))
}

/// build.ts's size for two numbers (a width and depth): one number for both, or a list of two; `def` when absent.
fn size2(rd: &mut Rd, key: &str, def: [f64; 2], lo: f64, hi: f64) -> Result<[f64; 2], String> {
    let v = rd.raw(key);
    if Rd::absent(v) {
        return Ok(def);
    }
    let list: Option<Vec<f64>> = match is_num(v) {
        Some(x) => Some(vec![x, x]),
        None => nums_n(v, 2),
    };
    let Some(list) = list else {
        return Err(rd.fail(&format!("{key} must be a number or a list of 2 numbers")));
    };
    if list.iter().any(|&x| x < lo || x > hi) {
        return Err(rd.fail(&format!("{key} must be between {} and {} mm", fmt(lo), fmt(hi))));
    }
    Ok([list[0], list[1]])
}

/// offsetLoop: a counter-clockwise loop with edge i moved out by dists[i] (in by a negative one), mitred; None if that folds it.
fn offset_loop(poly: &[P], dists: &[f64]) -> Option<Vec<P>> {
    let n = poly.len();
    let lines: Vec<(P, P)> = poly
        .iter()
        .enumerate()
        .map(|(i, &p)| {
            let d = punit(psub(poly[(i + 1) % n], p));
            (padd(p, pmul(pp(d.y, -d.x), dists[i])), d)
        })
        .collect();
    let out: Vec<P> = (0..n)
        .map(|k| {
            let a = lines[(k + n - 1) % n];
            let b = lines[k];
            meet(a.0, a.1, b.0, b.1).unwrap_or(b.0)
        })
        .collect();
    for i in 0..n {
        if pdot(psub(out[(i + 1) % n], out[i]), lines[i].1) <= 0.0 {
            return None;
        }
    }
    if is_simple(&out) && signed_area(&out) > 0.0 {
        Some(out)
    } else {
        None
    }
}

fn max_of(v: &[f64]) -> f64 {
    v.iter().cloned().fold(f64::NEG_INFINITY, f64::max)
}

fn min_of(v: &[f64]) -> f64 {
    v.iter().cloned().fold(f64::INFINITY, f64::min)
}

/// buildChimney: a stack (from a polygon, or a rectangle at a point), its cap and the pots on it.
fn chimney(input: &Value) -> Result<Value, String> {
    let (wh, spec, name, base_name) = inputs(input)?;
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    let outline: Vec<P> = if rd.has("outline") {
        polygon_of(&mut rd, "outline")?
    } else {
        let at = rd.pt("at")?;
        let [w, d] = size2(&mut rd, "size", [600.0, 450.0], 100.0, 10_000.0)?;
        let angle = rd.num("angle", Some(0.0), -360.0, 360.0, Unit::Deg)?;
        rect_around(at, w, d, angle)
    };
    let base = rd.num("base", Some(0.0), -100_000.0, 100_000.0, Unit::Mm)?;
    let top = rd.num("top", None, -100_000.0, 100_000.0, Unit::Mm)?;
    if top < base + 200.0 {
        return Err(rd.fail("top must be at least 200 above base"));
    }
    let color = rd.color("color", "#9a5a42")?;
    let cap = rd.boolean("cap", true)?;
    let mut pots = rd.int("pots", 1.0, 0.0, 4.0)?;
    let pot_color = rd.color("potColor", "#b0643c")?;
    let label = own(&mut em, name, base_name);
    let g = em.group(&label);
    let n = outline.len();
    em.add("Chimneys", tx(&[label.clone(), lit(" stack")]), &color, prism_of(&outline, base, top), Some(&g), None);
    if cap {
        if let Some(band) = offset_loop(&outline, &vec![50.0; n]) {
            em.add("Chimneys", tx(&[label.clone(), lit(" cap")]), &color, prism_of(&band, top - 150.0, top), Some(&g), None);
        }
    }
    if pots != 0.0 {
        // along the stack's longest side
        let mut longest = 0usize;
        for i in 0..n {
            if pdist(outline[i], outline[(i + 1) % n]) > pdist(outline[longest], outline[(longest + 1) % n]) {
                longest = i;
            }
        }
        let u = punit(psub(outline[(longest + 1) % n], outline[longest]));
        let v = pleft(u);
        let su: Vec<f64> = outline.iter().map(|&p| pdot(p, u)).collect();
        let sv: Vec<f64> = outline.iter().map(|&p| pdot(p, v)).collect();
        let lu = max_of(&su) - min_of(&su);
        let fit = 1.0_f64.max((lu / 280.0).floor());
        if pots > fit {
            let s = if fit == 1.0 { "" } else { "s" };
            em.note(lit(&format!("only {} pot{s} fit on the stack", fit as i64)));
            pots = fit;
        }
        let mu = (max_of(&su) + min_of(&su)) / 2.0;
        let mv = (max_of(&sv) + min_of(&sv)) / 2.0;
        let step = (lu / pots).min(330.0);
        let mut i = 0.0;
        while i < pots {
            let c = padd(pmul(u, mu + (i - (pots - 1.0) / 2.0) * step), pmul(v, mv));
            em.add("Chimneys", tx(&[label.clone(), lit(" pot")]), &pot_color, prism_of(&circle(c, 105.0, 12), top, top + 450.0), Some(&g), None);
            em.add("Chimneys", tx(&[label.clone(), lit(" pot")]), &pot_color, prism_of(&circle(c, 125.0, 12), top + 400.0, top + 470.0), Some(&g), None);
            i += 1.0;
        }
    }
    Ok(finish(em, &rd))
}

/// The operations of this module: 5 slab(where, spec, name, base), 6 opening(where, spec, name, "Door" or "Window"),
/// 7 steps(where, spec, name, "Steps"), 8 chimney(where, spec, name, "Chimney").
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        5 => slab(input),
        6 => opening(input),
        7 => steps(input),
        8 => chimney(input),
        _ => Err(format!("no operation {}", own + 600)),
    }
}
