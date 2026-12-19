//! build.ts's other elements in Rust, one operation each (from 605): slabs and floors (5). Each takes [where, spec, name,
//! base] (the element's name or null, and the name the output gives it when it has none) and gives { used, events }: the
//! fields read, and the events the TypeScript replays onto its output (walls.rs has the events).

use crate::build::{ccw_loop, circle, is_num, is_simple, nums_n, signed_area, P};
use crate::solids::{fmt, polygon_of, prism_of, rect_around, Rd, Unit};
use crate::walls::{door_in, fbox, fprofile, lit, meet, padd, part, path_of, pdist, pdot, pleft, pmul, pp, psub, punit, run_piece, tx, wall_runs, window_in, Em, Frame, Hole, Txt};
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

/// build.ts's offsetLine: a polyline moved d to its left (right when negative), mitred at its corners.
fn offset_line(path: &[P], d: f64) -> Vec<P> {
    let n = path.len();
    let dirs: Vec<P> = (0..n - 1).map(|i| punit(psub(path[i + 1], path[i]))).collect();
    (0..n)
        .map(|i| {
            let p = path[i];
            if i == 0 {
                return padd(p, pmul(pleft(dirs[0]), d));
            }
            if i == n - 1 {
                return padd(p, pmul(pleft(dirs[n - 2]), d));
            }
            let a = dirs[i - 1];
            let b = dirs[i];
            let m = if pdot(a, b) > -0.95 { meet(padd(p, pmul(pleft(a), d)), a, padd(p, pmul(pleft(b), d)), b) } else { None };
            m.unwrap_or(padd(p, pmul(pleft(b), d)))
        })
        .collect()
}

/// A surface kind's defaults (build.ts's SURFACES): colour, top, thickness, category, label and opacity.
struct Surf {
    color: &'static str,
    top: f64,
    thickness: f64,
    category: &'static str,
    label: &'static str,
    opacity: Option<f64>,
}

fn surface_def(kind: &str) -> Option<Surf> {
    let s = |color, top, thickness, category, label, opacity| Some(Surf { color, top, thickness, category, label, opacity });
    match kind {
        "ground" => s("#8c9a64", -30.0, 200.0, "Garden", "Ground", None),
        "lawn" => s("#6f9a3c", 0.0, 30.0, "Garden", "Lawn", None),
        "planting" => s("#5b4633", 5.0, 30.0, "Planting", "Planting bed", None),
        "water" => s("#4f7f99", 10.0, 30.0, "Garden", "Water", Some(70.0)),
        "gravel" => s("#c9bfa6", 10.0, 50.0, "Paving", "Gravel", None),
        "path" => s("#b9ab92", 15.0, 50.0, "Paving", "Path", None),
        "paving" => s("#a8957d", 20.0, 60.0, "Paving", "Paving", None),
        "patio" => s("#bdb5a6", 20.0, 60.0, "Paving", "Patio", None),
        "driveway" => s("#3d3d3f", 20.0, 100.0, "Paving", "Driveway", None),
        "decking" => s("#8a6a48", 150.0, 150.0, "Paving", "Decking", None),
        _ => None,
    }
}

/// buildSurface: a ground, lawn, bed, water, gravel, path, paving, patio, driveway or decking, from an outline or a path
/// and a width, with optional edging (its base kind comes in as the last input).
fn surface(input: &Value) -> Result<Value, String> {
    let (wh, spec, name, kind) = inputs(input)?;
    let def = surface_def(kind).ok_or_else(|| format!("no surface kind {kind}"))?;
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    let top = rd.num("top", Some(def.top), -100_000.0, 100_000.0, Unit::Mm)?;
    let thickness = rd.num("thickness", Some(def.thickness), 1.0, 10_000.0, Unit::Mm)?;
    let color = rd.color("color", def.color)?;
    let (outline, sides): (Vec<P>, Vec<Vec<P>>) = if rd.has("outline") {
        (polygon_of(&mut rd, "outline")?, Vec::new())
    } else if rd.has("path") {
        let (path, _) = path_of(&mut rd, "path", false)?;
        let width = rd.num("width", Some(if kind == "driveway" { 3000.0 } else { 1000.0 }), 100.0, 100_000.0, Unit::Mm)?;
        let lft = offset_line(&path, width / 2.0);
        let rgt = offset_line(&path, -width / 2.0);
        let mut both: Vec<P> = rgt.clone();
        both.extend(lft.iter().rev().cloned());
        if !is_simple(&both) {
            return Err(rd.fail("path turns too tightly for its width, or crosses itself"));
        }
        (ccw_loop(&both), vec![lft, rgt])
    } else {
        return Err(rd.fail("needs an outline, or a path and a width"));
    };
    let edging = rd.raw("edging");
    let label = own(&mut em, name, def.label);
    if Rd::absent(edging) || matches!(edging, Value::Bool(false)) {
        em.add(def.category, label, color.as_str(), prism_of(&outline, top - thickness, top), None, def.opacity);
        return Ok(finish(em, &rd));
    }
    let (mut ew, mut eh, mut ec) = (100.0, 50.0, "#9a948a".to_string());
    match edging {
        Value::Obj(_) => {
            let mut e = Rd::new(&format!("{wh}, edging"), edging);
            ew = e.num("width", Some(100.0), 20.0, 2000.0, Unit::Mm)?;
            eh = e.num("height", Some(50.0), 0.0, 2000.0, Unit::Mm)?;
            ec = e.color("color", &ec)?;
        }
        Value::Bool(true) => {}
        _ => return Err(rd.fail("edging must be true, false or {width, height, color}")),
    }
    let g = em.group(&label);
    em.add(def.category, label.clone(), color.as_str(), prism_of(&outline, top - thickness, top), Some(&g), def.opacity);
    let lines: Vec<(Vec<P>, bool)> = if sides.is_empty() { vec![(outline.clone(), true)] } else { sides.into_iter().map(|s| (s, false)).collect() };
    for (path, closed) in lines {
        let (runs, _) = wall_runs(&path, closed, ew);
        for run in &runs {
            em.add(def.category, tx(&[label.clone(), lit(" edging")]), &ec, prism_of(&run_piece(run, ew, f64::NEG_INFINITY, f64::INFINITY), top - thickness, top + eh), Some(&g), None);
        }
    }
    Ok(finish(em, &rd))
}

/// buildHedge: a hedge along a path, one box a run (grouped when there are several).
fn hedge(input: &Value) -> Result<Value, String> {
    let (wh, spec, name, base_name) = inputs(input)?;
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    let (path, closed) = path_of(&mut rd, "path", false)?;
    let width = rd.num("width", Some(600.0), 50.0, 10_000.0, Unit::Mm)?;
    let height = rd.num("height", Some(1500.0), 50.0, 20_000.0, Unit::Mm)?;
    let base = rd.num("base", Some(0.0), -100_000.0, 100_000.0, Unit::Mm)?;
    let color = rd.color("color", "#3f6b2e")?;
    let label = own(&mut em, name, base_name);
    let (runs, _) = wall_runs(&path, closed, width);
    let g = if runs.len() > 1 { Some(em.group(&label)) } else { None };
    for run in &runs {
        em.add("Planting", label.clone(), color.as_str(), prism_of(&run_piece(run, width, f64::NEG_INFINITY, f64::INFINITY), base, base + height), g.as_ref(), None);
    }
    Ok(finish(em, &rd))
}

/// buildFence: posts and panels (or pickets, or rails) along a path, with the posts at the ends.
fn fence(input: &Value) -> Result<Value, String> {
    let (wh, spec, name, base_name) = inputs(input)?;
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    let (path, closed) = path_of(&mut rd, "path", false)?;
    let style = rd.pick("style", &["panel", "picket", "post-and-rail", "close-board"], "panel")?;
    let height = rd.num("height", Some(if style == "picket" { 1000.0 } else if style == "post-and-rail" { 1200.0 } else { 1800.0 }), 300.0, 5000.0, Unit::Mm)?;
    let spacing = rd.num("postSpacing", Some(1800.0), 300.0, 10_000.0, Unit::Mm)?;
    let base = rd.num("base", Some(0.0), -100_000.0, 100_000.0, Unit::Mm)?;
    let color = rd.color("color", if style == "picket" { "#ecebe6" } else { "#7d5f40" })?;
    let label = own(&mut em, name, base_name);
    let g = em.group(&label);
    let col = color.as_str();
    let m = path.len();
    let n = if closed { m } else { m - 1 };
    let post_top = height + if style == "post-and-rail" { 0.0 } else { 75.0 };
    for i in 0..n {
        let a = path[i];
        let b = path[(i + 1) % m];
        let l = pdist(a, b);
        let u = punit(psub(b, a));
        let f = Frame { o: a, s: u, n: pleft(u), z: base };
        let bays = 1.0_f64.max((l / spacing - 1e-9).ceil());
        let bays_n = bays as usize;
        let posts: Vec<f64> = (0..=bays_n).map(|k| (l * k as f64) / bays).collect();
        for (k, &s) in posts.iter().enumerate() {
            // each corner's post comes once, with the run leaving it
            if k == bays_n && (closed || i < n - 1) {
                continue;
            }
            part(&mut em, &label, &g, "post", col, fbox(&f, s - 50.0, s + 50.0, -50.0, 50.0, 0.0, post_top), "Fences", None);
        }
        for k in 0..bays_n {
            let s0 = posts[k] + 50.0;
            let s1 = posts[k + 1] - 50.0;
            if s1 - s0 < 50.0 {
                continue;
            }
            if style == "panel" || style == "close-board" {
                part(&mut em, &label, &g, "gravel board", col, fbox(&f, s0, s1, -12.0, 12.0, 0.0, 150.0), "Fences", None);
                let panel_name = if style == "panel" { "panel" } else { "boards" };
                part(&mut em, &label, &g, panel_name, col, fbox(&f, s0, s1, -15.0, 15.0, 150.0, height - if style == "close-board" { 30.0 } else { 0.0 }), "Fences", None);
                if style == "close-board" {
                    part(&mut em, &label, &g, "capping", col, fbox(&f, s0 - 50.0, s1 + 50.0, -35.0, 35.0, height - 30.0, height), "Fences", None);
                    for z in [350.0, height - 420.0] {
                        part(&mut em, &label, &g, "arris rail", col, fbox(&f, s0, s1, -60.0, -15.0, z, z + 70.0), "Fences", None);
                    }
                }
            } else if style == "picket" {
                for z in [250.0, height - 300.0] {
                    part(&mut em, &label, &g, "rail", col, fbox(&f, s0 - 50.0, s1 + 50.0, -40.0, -15.0, z, z + 70.0), "Fences", None);
                }
                let pw = 75.0;
                let gap = 55.0;
                let count = 1.0_f64.max(((s1 - s0 + gap) / (pw + gap)).floor());
                let start = (s0 + s1) / 2.0 - (count * pw + (count - 1.0) * gap) / 2.0;
                let mut j = 0.0;
                while j < count {
                    let p0 = start + j * (pw + gap);
                    let p1 = p0 + pw;
                    let prof = [(p0, 40.0), (p1, 40.0), (p1, height - 60.0), ((p0 + p1) / 2.0, height), (p0, height - 60.0)];
                    part(&mut em, &label, &g, "picket", col, fprofile(&f, &prof, -15.0, 5.0), "Fences", None);
                    j += 1.0;
                }
            } else {
                for t in [0.3, 0.6, 0.9] {
                    let z = height * t;
                    part(&mut em, &label, &g, "rail", col, fbox(&f, s0 - 50.0, s1 + 50.0, 50.0, 90.0, z - 45.0, z + 45.0), "Fences", None);
                }
            }
        }
    }
    if !closed {
        let a = path[m - 2];
        let b = path[m - 1];
        let u = punit(psub(b, a));
        let end = Frame { o: b, s: u, n: pleft(u), z: base };
        part(&mut em, &label, &g, "post", col, fbox(&end, -50.0, 50.0, -50.0, 50.0, 0.0, post_top), "Fences", None);
    }
    Ok(finish(em, &rd))
}

/// The operations of this module: 5 slab(where, spec, name, base), 6 opening(where, spec, name, "Door" or "Window"),
/// 7 steps(where, spec, name, "Steps"), 8 chimney(where, spec, name, "Chimney"), 9 surface(where, spec, name, kind),
/// 10 hedge(where, spec, name, "Hedge"), 11 fence(where, spec, name, "Fence").
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        5 => slab(input),
        6 => opening(input),
        7 => steps(input),
        8 => chimney(input),
        9 => surface(input),
        10 => hedge(input),
        11 => fence(input),
        _ => Err(format!("no operation {}", own + 600)),
    }
}
